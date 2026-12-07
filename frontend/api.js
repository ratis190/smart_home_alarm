/**
 * api.js
 * Unified communication adapter.
 * Transparently switches between the local MockAlarmEngine (Demo Mode)
 * and the HTTPS Flask Relay API (Live Hardware Mode).
 */
(function (global) {
  const STORAGE_KEY = "smart_home_alarm_config_v1";

  const defaultConfig = {
    mode: "demo",       // "demo" | "live"
    apiBaseUrl: "https://ratis.pythonanywhere.com](https://ratis.pythonanywhere.com",     // e.g. "https://username.pythonanywhere.com"
    apiPin: "",         // Optional X-Panel-Pin header
    pollIntervalMs: 1500
  };

  function loadConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...defaultConfig };
      return { ...defaultConfig, ...JSON.parse(raw) };
    } catch {
      return { ...defaultConfig };
    }
  }

  let config = loadConfig();

  function saveConfig(partial) {
    config = {
      ...config,
      ...partial,
      apiBaseUrl: (partial.apiBaseUrl ?? config.apiBaseUrl).trim().replace(/\/+$/, ""),
      pollIntervalMs: Math.max(500, Math.min(10000, Number(partial.pollIntervalMs ?? config.pollIntervalMs) || 1500))
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // Ignore storage quota errors in restricted browsing modes
    }
    return { ...config };
  }

  async function liveRequest(path, options = {}) {
    if (!config.apiBaseUrl) {
      throw new Error("Live Backend URL is not configured yet.");
    }

    const headers = {
      "Content-Type": "application/json",
      ...(options.headers || {})
    };

    if (config.apiPin) {
      headers["X-Panel-Pin"] = config.apiPin;
    }

    const response = await fetch(`${config.apiBaseUrl}${path}`, {
      ...options,
      headers
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status}: ${text || response.statusText}`);
    }

    return response.json();
  }

  const AlarmAPI = {
    getConfig() {
      return { ...config };
    },

    updateConfig(partial) {
      return saveConfig(partial);
    },

    isDemoMode() {
      return config.mode === "demo";
    },

    async getState() {
      if (config.mode === "demo") {
        return global.MockAlarmEngine.getState();
      }
      const data = await liveRequest("/api/state", { method: "GET" });
      return {
        ...data,
        syncing: Boolean(data.desired_armed) !== Boolean(data.armed)
      };
    },

    async setMode(armed) {
      if (config.mode === "demo") {
        return global.MockAlarmEngine.setMode(armed);
      }
      return liveRequest("/api/mode", {
        method: "POST",
        body: JSON.stringify({ armed: Boolean(armed) })
      });
    },

    async resetAlarm() {
      if (config.mode === "demo") {
        return global.MockAlarmEngine.resetAlarm();
      }
      return liveRequest("/api/alarm/reset", { method: "POST" });
    },

    async clearEvents() {
      if (config.mode === "demo") {
        return global.MockAlarmEngine.clearEvents();
      }
      return liveRequest("/api/events", { method: "DELETE" });
    }
  };

  global.AlarmAPI = AlarmAPI;
})(window);