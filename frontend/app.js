/**
 * app.js
 * Dashboard controller: binds DOM elements, polls AlarmAPI,
 * animates the SVG mini-home floor plan, PCB LEDs (D2/D3), and event log.
 */
(function () {
  const el = {
    // Mode & connection
    btnModeDemo: document.getElementById("btn-mode-demo"),
    btnModeLive: document.getElementById("btn-mode-live"),
    deviceBadge: document.getElementById("device-badge"),
    deviceBadgeText: document.getElementById("device-badge-text"),
    floorplanHint: document.getElementById("floorplan-hint"),

    // Banners
    alarmBanner: document.getElementById("alarm-banner"),
    alarmBannerDetail: document.getElementById("alarm-banner-detail"),
    btnResetAlarm: document.getElementById("btn-reset-alarm"),
    errorBanner: document.getElementById("error-banner"),
    errorBannerText: document.getElementById("error-banner-text"),
    btnErrorSettings: document.getElementById("btn-error-settings"),

    // Floor plan SVG zones
    systemStateChip: document.getElementById("system-state-chip"),
    zoneRoom1: document.getElementById("zone-room1"),
    zoneRoom2: document.getElementById("zone-room2"),
    zoneDoor: document.getElementById("zone-door"),
    room1StatusText: document.getElementById("room1-status-text"),
    room2StatusText: document.getElementById("room2-status-text"),
    doorStatusText: document.getElementById("door-status-text"),
    lastSyncTime: document.getElementById("last-sync-time"),

    // Arm / Disarm controls
    btnArm: document.getElementById("btn-arm"),
    btnDisarm: document.getElementById("btn-disarm"),
    syncIndicator: document.getElementById("sync-indicator"),

    // Physical LEDs
    ledD2Bulb: document.getElementById("led-d2-bulb"),
    ledD2State: document.getElementById("led-d2-state"),
    ledD3Bulb: document.getElementById("led-d3-bulb"),
    ledD3State: document.getElementById("led-d3-state"),

    // Sensor readout pills
    pillPir1: document.getElementById("pill-pir1"),
    pillPir2: document.getElementById("pill-pir2"),
    pillDoor: document.getElementById("pill-door"),

    // Simulator card
    simulatorCard: document.getElementById("simulator-card"),
    simPir1: document.getElementById("sim-pir1"),
    simPir2: document.getElementById("sim-pir2"),
    simDoor: document.getElementById("sim-door"),
    simOffline: document.getElementById("sim-offline"),

    // Event log
    eventCount: document.getElementById("event-count"),
    eventLogList: document.getElementById("event-log-list"),
    btnClearLog: document.getElementById("btn-clear-log"),

    // Settings modal
    btnOpenSettings: document.getElementById("btn-open-settings"),
    btnCloseSettings: document.getElementById("btn-close-settings"),
    btnCancelSettings: document.getElementById("btn-cancel-settings"),
    settingsModal: document.getElementById("settings-modal"),
    settingsForm: document.getElementById("settings-form"),
    inputApiUrl: document.getElementById("input-api-url"),
    inputApiPin: document.getElementById("input-api-pin"),
    inputPollMs: document.getElementById("input-poll-ms")
  };

  let pollHandle = null;
  let lastRenderedLogSignature = "";

  function formatTime(isoString) {
    if (!isoString) return "—";
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
  }

  function updateModeChrome() {
    const isDemo = window.AlarmAPI.isDemoMode();
    document.body.classList.toggle("mode-demo", isDemo);
    document.body.classList.toggle("mode-live", !isDemo);

    el.btnModeDemo.classList.toggle("active", isDemo);
    el.btnModeLive.classList.toggle("active", !isDemo);
    el.simulatorCard.classList.toggle("hidden", !isDemo);

    el.floorplanHint.textContent = isDemo
      ? "Demo Mode: Click Room 1, Room 2, or the inter-room door to simulate physical sensors."
      : "Live Mode: Displaying real-time GPIO states polled from STM32L476RGT6 via ESP-01.";

    if (isDemo) {
      el.errorBanner.classList.add("hidden");
    }
  }

  function setSensorPill(pillEl, isActive, isBreach, activeText, clearText) {
    pillEl.className = "sensor-pill " + (isBreach ? "breach" : isActive ? "active" : "clear");
    pillEl.textContent = isActive ? activeText : clearText;
  }

  function renderLed(bulbEl, textEl, isOn) {
    bulbEl.classList.toggle("on", isOn);
    bulbEl.classList.toggle("off", !isOn);
    textEl.textContent = isOn ? "ON · HIGH (3.3V)" : "OFF · LOW (0V)";
  }

  function renderEventLog(events) {
    const list = Array.isArray(events) ? events : [];
    const signature = list.length + ":" + (list[0]?.id ?? "none");
    if (signature === lastRenderedLogSignature) return;
    lastRenderedLogSignature = signature;

    el.eventCount.textContent = `${list.length} ${list.length === 1 ? "event" : "events"}`;
    el.eventLogList.textContent = "";

    if (list.length === 0) {
      const emptyLi = document.createElement("li");
      emptyLi.className = "log-empty";
      emptyLi.textContent = "No events recorded yet.";
      el.eventLogList.appendChild(emptyLi);
      return;
    }

    const fragment = document.createDocumentFragment();
    list.forEach((evt) => {
      const li = document.createElement("li");
      li.className = "event-row";

      const timeSpan = document.createElement("span");
      timeSpan.className = "event-time";
      timeSpan.textContent = formatTime(evt.timestamp);

      const badgeSpan = document.createElement("span");
      const safeType = ["ALARM", "SENSOR", "SYSTEM"].includes(evt.type) ? evt.type : "SYSTEM";
      badgeSpan.className = `event-badge ${safeType}`;
      badgeSpan.textContent = safeType;

      const sourceSpan = document.createElement("span");
      sourceSpan.className = "event-source";
      sourceSpan.textContent = evt.source || "System";

      const msgSpan = document.createElement("span");
      msgSpan.className = "event-msg";
      msgSpan.textContent = evt.message || "";

      li.append(timeSpan, badgeSpan, sourceSpan, msgSpan);
      fragment.appendChild(li);
    });

    el.eventLogList.appendChild(fragment);
  }

  function renderState(state) {
    el.errorBanner.classList.add("hidden");

    // 1. Device online/offline badge
    const online = Boolean(state.device_online);
    el.deviceBadge.classList.toggle("online", online);
    el.deviceBadge.classList.toggle("offline", !online);
    el.deviceBadgeText.textContent = online ? "STM32 ONLINE" : "STM32 OFFLINE";
    el.simOffline.textContent = online ? "Simulate STM32 Offline" : "Reconnect STM32";

    // 2. System Armed / Disarmed / Alarm state chip & controls
    const armed = Boolean(state.armed);
    const alarm = Boolean(state.alarm_triggered);
    const syncing = Boolean(state.syncing);

    el.syncIndicator.classList.toggle("hidden", !syncing);
    el.btnArm.classList.toggle("is-active", Boolean(state.desired_armed));
    el.btnDisarm.classList.toggle("is-active", !Boolean(state.desired_armed));

    el.systemStateChip.className = "state-chip " + (alarm ? "alarm" : armed ? "armed" : "disarmed");
    el.systemStateChip.textContent = alarm ? "ALARM TRIGGERED" : armed ? "ARMED" : "DISARMED";

    // 3. Active Alarm Banner
    el.alarmBanner.classList.toggle("hidden", !alarm);
    if (alarm) {
      el.alarmBannerDetail.textContent = state.alarm_source
        ? `Triggered by ${state.alarm_source}. Inspect the zone or disarm the system.`
        : "Security zone violated while armed.";
    }

    // 4. Physical PCB LEDs (D2 Yellow PA7 / D3 Green PA6)
    renderLed(el.ledD2Bulb, el.ledD2State, Number(state.led_d2) === 1);
    renderLed(el.ledD3Bulb, el.ledD3State, Number(state.led_d3) === 1);

    // 5. Sensors & Interactive SVG Floor Plan
    const pir1 = Number(state.pir1) === 1;
    const pir2 = Number(state.pir2) === 1;
    const doorOpen = Number(state.door) === 1;

    const pir1Breach = alarm && (pir1 || (state.alarm_source || "").includes("PIR 1"));
    const pir2Breach = alarm && (pir2 || (state.alarm_source || "").includes("PIR 2"));
    const doorBreach = alarm && (doorOpen || (state.alarm_source || "").includes("Door"));

    // Room 1 SVG
    el.zoneRoom1.classList.toggle("motion-active", pir1 && !pir1Breach);
    el.zoneRoom1.classList.toggle("alarm-breach", pir1Breach);
    el.room1StatusText.textContent = pir1Breach ? "BREACH!" : pir1 ? "MOTION DETECTED" : "CLEAR";

    // Room 2 SVG
    el.zoneRoom2.classList.toggle("motion-active", pir2 && !pir2Breach);
    el.zoneRoom2.classList.toggle("alarm-breach", pir2Breach);
    el.room2StatusText.textContent = pir2Breach ? "BREACH!" : pir2 ? "MOTION DETECTED" : "CLEAR";

    // Door SVG
    el.zoneDoor.classList.toggle("door-open", doorOpen);
    el.zoneDoor.classList.toggle("alarm-breach", doorBreach);
    el.doorStatusText.textContent = doorBreach
      ? "BREACH · OPEN (1)"
      : doorOpen
        ? "OPEN (1)"
        : "CLOSED (0)";

    // Sidebar sensor pills
    setSensorPill(el.pillPir1, pir1, pir1Breach, "1 · MOTION", "0 · CLEAR");
    setSensorPill(el.pillPir2, pir2, pir2Breach, "1 · MOTION", "0 · CLEAR");
    setSensorPill(el.pillDoor, doorOpen, doorBreach, "1 · OPEN", "0 · CLOSED");

    // Timestamp
    el.lastSyncTime.textContent = formatTime(state.last_seen);

    // 6. Event Log
    renderEventLog(state.events);
  }

  async function refreshState() {
    try {
      const state = await window.AlarmAPI.getState();
      renderState(state);
    } catch (err) {
      el.errorBannerText.textContent = `Live API Error: ${err.message}`;
      el.errorBanner.classList.remove("hidden");
      el.deviceBadge.classList.remove("online");
      el.deviceBadge.classList.add("offline");
      el.deviceBadgeText.textContent = "API UNREACHABLE";
    }
  }

  function startPolling() {
    if (pollHandle) clearInterval(pollHandle);
    const interval = window.AlarmAPI.isDemoMode()
      ? 400
      : window.AlarmAPI.getConfig().pollIntervalMs;

    refreshState();
    pollHandle = setInterval(refreshState, interval);
  }

  // ---------- Settings Modal ----------
  function openSettings() {
    const cfg = window.AlarmAPI.getConfig();
    el.inputApiUrl.value = cfg.apiBaseUrl;
    el.inputApiPin.value = cfg.apiPin;
    el.inputPollMs.value = cfg.pollIntervalMs;
    el.settingsModal.classList.remove("hidden");
  }

  function closeSettings() {
    el.settingsModal.classList.add("hidden");
  }

  // ---------- Event Listeners ----------
  el.btnModeDemo.addEventListener("click", () => {
    window.AlarmAPI.updateConfig({ mode: "demo" });
    updateModeChrome();
    startPolling();
  });

  el.btnModeLive.addEventListener("click", () => {
    const cfg = window.AlarmAPI.getConfig();
    window.AlarmAPI.updateConfig({ mode: "live" });
    updateModeChrome();
    if (!cfg.apiBaseUrl) {
      openSettings();
    }
    startPolling();
  });

  el.btnArm.addEventListener("click", async () => {
    try {
      await window.AlarmAPI.setMode(true);
      await refreshState();
    } catch (err) {
      el.errorBannerText.textContent = err.message;
      el.errorBanner.classList.remove("hidden");
    }
  });

  el.btnDisarm.addEventListener("click", async () => {
    try {
      await window.AlarmAPI.setMode(false);
      await refreshState();
    } catch (err) {
      el.errorBannerText.textContent = err.message;
      el.errorBanner.classList.remove("hidden");
    }
  });

  el.btnResetAlarm.addEventListener("click", async () => {
    try {
      await window.AlarmAPI.resetAlarm();
      await refreshState();
    } catch (err) {
      el.errorBannerText.textContent = err.message;
      el.errorBanner.classList.remove("hidden");
    }
  });

  el.btnClearLog.addEventListener("click", async () => {
    try {
      await window.AlarmAPI.clearEvents();
      lastRenderedLogSignature = "";
      await refreshState();
    } catch (err) {
      el.errorBannerText.textContent = err.message;
      el.errorBanner.classList.remove("hidden");
    }
  });

  // Demo Mode: Direct clicks on the SVG Floor Plan
  function bindFloorplanTrigger(zoneEl, handler) {
    zoneEl.addEventListener("click", () => {
      if (!window.AlarmAPI.isDemoMode()) return;
      handler();
      refreshState();
    });
    zoneEl.addEventListener("keydown", (e) => {
      if (!window.AlarmAPI.isDemoMode()) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        handler();
        refreshState();
      }
    });
  }

  bindFloorplanTrigger(el.zoneRoom1, () => window.MockAlarmEngine.triggerPir(1));
  bindFloorplanTrigger(el.zoneRoom2, () => window.MockAlarmEngine.triggerPir(2));
  bindFloorplanTrigger(el.zoneDoor, () => window.MockAlarmEngine.toggleDoor());

  // Demo Mode: Sidebar Simulator Buttons
  el.simPir1.addEventListener("click", () => {
    window.MockAlarmEngine.triggerPir(1);
    refreshState();
  });

  el.simPir2.addEventListener("click", () => {
    window.MockAlarmEngine.triggerPir(2);
    refreshState();
  });

  el.simDoor.addEventListener("click", () => {
    window.MockAlarmEngine.toggleDoor();
    refreshState();
  });

  el.simOffline.addEventListener("click", () => {
    window.MockAlarmEngine.toggleOnline();
    refreshState();
  });

  // Settings modal handlers
  el.btnOpenSettings.addEventListener("click", openSettings);
  el.btnErrorSettings.addEventListener("click", openSettings);
  el.btnCloseSettings.addEventListener("click", closeSettings);
  el.btnCancelSettings.addEventListener("click", closeSettings);

  el.settingsModal.addEventListener("click", (e) => {
    if (e.target === el.settingsModal) closeSettings();
  });

  el.settingsForm.addEventListener("submit", (e) => {
    e.preventDefault();
    window.AlarmAPI.updateConfig({
      mode: "live",
      apiBaseUrl: el.inputApiUrl.value,
      apiPin: el.inputApiPin.value,
      pollIntervalMs: el.inputPollMs.value
    });
    closeSettings();
    updateModeChrome();
    startPolling();
  });

  // Initialize dashboard
  updateModeChrome();
  startPolling();
})();