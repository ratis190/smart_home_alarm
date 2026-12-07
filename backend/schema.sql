CREATE TABLE IF NOT EXISTS system_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    desired_armed INTEGER NOT NULL DEFAULT 0,
    armed INTEGER NOT NULL DEFAULT 0,
    led_d2 INTEGER NOT NULL DEFAULT 0,
    led_d3 INTEGER NOT NULL DEFAULT 1,
    pir1 INTEGER NOT NULL DEFAULT 0,
    pir2 INTEGER NOT NULL DEFAULT 0,
    door INTEGER NOT NULL DEFAULT 0,
    alarm_triggered INTEGER NOT NULL DEFAULT 0,
    alarm_source TEXT,
    last_seen TEXT
);

INSERT OR IGNORE INTO system_state (
    id, desired_armed, armed, led_d2, led_d3, pir1, pir2, door, alarm_triggered, alarm_source, last_seen
) VALUES (1, 0, 0, 0, 1, 0, 0, 0, 0, NULL, NULL);

CREATE TABLE IF NOT EXISTS event_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    type TEXT NOT NULL,
    source TEXT NOT NULL,
    message TEXT NOT NULL
);