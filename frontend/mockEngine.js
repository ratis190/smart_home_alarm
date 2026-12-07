/**
 * mockEngine.js
 * In-browser simulator mirroring the physical STM32L476RGT6 + ESP-01 alarm board.
 * Enforces the exact hardware contracts:
 *  - PIR 1 (PC7), PIR 2 (PC0): 1 = motion detected
 *  - Door Reed Switch (PA0): 1 = door open, 0 = closed
 *  - Yellow LED D2 (PA7): ON when armed, OFF when disarmed
 *  - Green LED D3 (PA6): ON when disarmed, OFF when armed (mutually exclusive)
 */
(function (global) {
  const MAX_EVENTS = 50;
  const PIR_PULSE_MS = 3500;
  const MOCK_POLL_DELAY_MS = 550;

  let nextEventId = 1;
  let pirTimers = { 1: null, 2: null };
  let syncTimer = null;

  const state = {
    desired_armed: false,
    armed: false,
    led_d2: 0, // PA7 Yellow (Armed)
    led_d3: 1, // PA6 Green  (Disarmed)
    pir1: 0,   // PC7 Room 1
    pir2: 0,   // PC0 Room 2
    door: 0,   // PA0 Inter-room door
    alarm_triggered: false,
    alarm_source: null,
    device_online: true,
    last_seen: new Date().toISOString(),
    events: []
  };

  function addEvent(type, source, message) {
    state.events.unshift({
      id: nextEventId++,
      timestamp: new Date().toISOString(),
      type,
      source,
      message
    });
    if (state.events.length > MAX_EVENTS) {
      state.events.length = MAX_EVENTS;
    }
  }

  function applyHardwareArmState() {
    state.armed = state.desired_armed;
    // Mutual exclusion: D2 and D3 are never lit simultaneously in steady state
    state.led_d2 = state.armed ? 1 : 0;
    state.led_d3 = state.armed ? 0 : 1;
    state.last_seen = new Date().toISOString();

    if (state.armed) {
      addEvent("SYSTEM", "STM32 Board", "System ARMED — LED D2 (Yellow) ON, D3 (Green) OFF.");
      // If the door is already open when armed, immediately flag a breach
      if (state.door === 1) {
        triggerAlarm("Door Reed Switch (PA0)", "Door left open while arming system!");
      }
    } else {
      const wasBreached = state.alarm_triggered;
      state.alarm_triggered = false;
      state.alarm_source = null;
      addEvent(
        "SYSTEM",
        "STM32 Board",
        wasBreached
          ? "System DISARMED — LED D3 (Green) ON, active alarm cleared."
          : "System DISARMED — LED D3 (Green) ON, D2 (Yellow) OFF."
      );
    }
  }

  function triggerAlarm(source, message) {
    state.alarm_triggered = true;
    state.alarm_source = source;
    addEvent("ALARM", source, message);
  }

  // Seed initial startup log entry
  addEvent("SYSTEM", "Demo Engine", "Simulated STM32L476RGT6 initialized in DISARMED state.");

  const MockAlarmEngine = {
    getState() {
      if (state.device_online) {
        state.last_seen = new Date().toISOString();
      }
      return {
        ...state,
        syncing: state.desired_armed !== state.armed,
        events: state.events.map((e) => ({ ...e }))
      };
    },

    setMode(targetArmed) {
      const armedBool = Boolean(targetArmed);
      if (state.desired_armed === armedBool && state.armed === armedBool) {
        return this.getState();
      }

      state.desired_armed = armedBool;
      addEvent(
        "SYSTEM",
        "Web Dashboard",
        `Command queued: ${armedBool ? "ARM" : "DISARM"} (waiting for ESP-01 poll).`
      );

      if (syncTimer) clearTimeout(syncTimer);
      if (state.device_online) {
        syncTimer = setTimeout(() => {
          if (state.device_online) {
            applyHardwareArmState();
          }
        }, MOCK_POLL_DELAY_MS);
      }

      return this.getState();
    },

    resetAlarm() {
      if (!state.alarm_triggered) return this.getState();
      state.alarm_triggered = false;
      state.alarm_source = null;
      addEvent("SYSTEM", "Web Dashboard", "Active alarm acknowledged and reset.");
      return this.getState();
    },

    clearEvents() {
      state.events = [];
      return this.getState();
    },

    // --- Hardware Simulator Actions ---
    triggerPir(sensorNumber) {
      if (!state.device_online) {
        addEvent("SYSTEM", "Simulator", `Ignored PIR ${sensorNumber} trigger — STM32 is OFFLINE.`);
        return this.getState();
      }

      const key = sensorNumber === 1 ? "pir1" : "pir2";
      const label = sensorNumber === 1 ? "PIR 1 (Room 1 · PC7)" : "PIR 2 (Room 2 · PC0)";

      state[key] = 1;
      state.last_seen = new Date().toISOString();

      if (state.armed) {
        triggerAlarm(label, `Motion breach detected in Room ${sensorNumber}!`);
      } else {
        addEvent("SENSOR", label, `Motion detected in Room ${sensorNumber} (system disarmed).`);
      }

      if (pirTimers[sensorNumber]) clearTimeout(pirTimers[sensorNumber]);
      pirTimers[sensorNumber] = setTimeout(() => {
        state[key] = 0;
      }, PIR_PULSE_MS);

      return this.getState();
    },

    toggleDoor() {
      if (!state.device_online) {
        addEvent("SYSTEM", "Simulator", "Ignored door event — STM32 is OFFLINE.");
        return this.getState();
      }

      state.door = state.door === 1 ? 0 : 1;
      state.last_seen = new Date().toISOString();
      const label = "Door Reed Switch (PA0)";

      if (state.door === 1) {
        if (state.armed) {
          triggerAlarm(label, "Inter-room door opened while system ARMED!");
        } else {
          addEvent("SENSOR", label, "Inter-room door opened (system disarmed).");
        }
      } else {
        addEvent("SENSOR", label, "Inter-room door closed (magnetic contact restored).");
      }

      return this.getState();
    },

    toggleOnline() {
      state.device_online = !state.device_online;
      if (state.device_online) {
        state.last_seen = new Date().toISOString();
        addEvent("SYSTEM", "ESP-01 Wi-Fi", "Hardware reconnected to relay server.");
        if (state.desired_armed !== state.armed) {
          applyHardwareArmState();
        }
      } else {
        addEvent("SYSTEM", "ESP-01 Wi-Fi", "Heartbeat lost — STM32 marked OFFLINE.");
      }
      return this.getState();
    }
  };

  global.MockAlarmEngine = MockAlarmEngine;
})(window);