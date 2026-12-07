import os
import sqlite3
import threading
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

from dotenv import load_dotenv
from flask import Flask, Response, jsonify, request
from flask_cors import CORS

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE_DIR, ".env"))

DB_PATH = os.path.join(BASE_DIR, "alarm.db")
SCHEMA_PATH = os.path.join(BASE_DIR, "schema.sql")

DEVICE_KEY = os.getenv("DEVICE_KEY", "dev-key")
PANEL_PIN = os.getenv("PANEL_PIN", "").strip()
ALLOWED_ORIGINS = os.getenv("ALLOWED_ORIGINS", "*")
DEVICE_TIMEOUT_SEC = int(os.getenv("DEVICE_TIMEOUT_SEC", "15"))
CALLMEBOT_USER = os.getenv("CALLMEBOT_TELEGRAM_USER", "").strip()

app = Flask(__name__)
CORS(
    app,
    resources={r"/api/*": {"origins": ALLOWED_ORIGINS}},
    allow_headers=["Content-Type", "X-Panel-Pin"],
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def get_db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with get_db() as conn:
        with open(SCHEMA_PATH, "r", encoding="utf-8") as f:
            conn.executescript(f.read())


def log_event(conn: sqlite3.Connection, event_type: str, source: str, message: str) -> None:
    conn.execute(
        "INSERT INTO event_logs (timestamp, type, source, message) VALUES (?, ?, ?, ?)",
        (utc_now_iso(), event_type, source, message),
    )
    # Keep the latest 100 events in SQLite
    conn.execute(
        """
        DELETE FROM event_logs
        WHERE id NOT IN (SELECT id FROM event_logs ORDER BY id DESC LIMIT 100)
        """
    )


def send_callmebot_async(text: str) -> None:
    """Optional Telegram alert via CallMeBot API (non-blocking)."""
    if not CALLMEBOT_USER:
        return

    def _worker() -> None:
        try:
            params = urllib.parse.urlencode({"user": CALLMEBOT_USER, "text": text})
            url = f"https://api.callmebot.com/text.php?{params}"
            with urllib.request.urlopen(url, timeout=5):
                pass
        except Exception:
            # Never crash hardware sync if external alert service is unreachable
            pass

    threading.Thread(target=_worker, daemon=True).start()


def is_device_online(last_seen_iso: str | None) -> bool:
    if not last_seen_iso:
        return False
    try:
        last_dt = datetime.strptime(last_seen_iso, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        return (datetime.now(timezone.utc) - last_dt) <= timedelta(seconds=DEVICE_TIMEOUT_SEC)
    except ValueError:
        return False


def build_state_payload(conn: sqlite3.Connection) -> dict:
    row = conn.execute("SELECT * FROM system_state WHERE id = 1").fetchone()
    events = conn.execute(
        "SELECT id, timestamp, type, source, message FROM event_logs ORDER BY id DESC LIMIT 50"
    ).fetchall()

    return {
        "desired_armed": bool(row["desired_armed"]),
        "armed": bool(row["armed"]),
        "led_d2": int(row["led_d2"]),
        "led_d3": int(row["led_d3"]),
        "pir1": int(row["pir1"]),
        "pir2": int(row["pir2"]),
        "door": int(row["door"]),
        "alarm_triggered": bool(row["alarm_triggered"]),
        "alarm_source": row["alarm_source"],
        "device_online": is_device_online(row["last_seen"]),
        "last_seen": row["last_seen"],
        "events": [dict(e) for e in events],
    }


def check_panel_pin():
    if not PANEL_PIN:
        return None
    provided = request.headers.get("X-Panel-Pin", "").strip()
    if provided != PANEL_PIN:
        return jsonify({"error": "Invalid or missing panel PIN"}), 401
    return None


def parse_bit(value: str | None, default: int = 0) -> int:
    return 1 if str(value).strip() == "1" else default


# Initialize SQLite tables immediately (works under WSGI / PythonAnywhere)
init_db()


@app.route("/", methods=["GET"])
def healthcheck():
    return jsonify({"status": "ok", "service": "Smart Home Alarm Relay API"})


# =========================================================================
# 1. HARDWARE ENDPOINT FOR STM32 + ESP-01 (HTTP Port 80, Plain Text Reply)
# =========================================================================
@app.route("/hw/sync", methods=["POST", "GET"])
def hardware_sync():
    key = request.args.get("key", "")
    if key != DEVICE_KEY:
        return Response("ERR:AUTH\n", status=401, mimetype="text/plain")

    pir1 = parse_bit(request.args.get("pir1"))
    pir2 = parse_bit(request.args.get("pir2"))
    door = parse_bit(request.args.get("door"))
    d2 = parse_bit(request.args.get("d2"))
    d3 = parse_bit(request.args.get("d3"))

    # Confirmed hardware armed state mirrors the physical LEDs (D2 ON, D3 OFF)
    hw_armed = 1 if (d2 == 1 and d3 == 0) else 0
    now_iso = utc_now_iso()

    with get_db() as conn:
        prev = conn.execute("SELECT * FROM system_state WHERE id = 1").fetchone()
        desired_armed = int(prev["desired_armed"])
        alarm_triggered = int(prev["alarm_triggered"])
        alarm_source = prev["alarm_source"]

        # Log hardware arm/disarm confirmation on state transition
        if hw_armed != int(prev["armed"]):
            if hw_armed == 1:
                log_event(conn, "SYSTEM", "STM32 Board", "System ARMED — LED D2 (Yellow) ON, D3 (Green) OFF.")
                if door == 1:
                    alarm_triggered = 1
                    alarm_source = "Door Reed Switch (PA0)"
                    log_event(conn, "ALARM", alarm_source, "Door left open while arming system!")
                    send_callmebot_async("ALARM: Door open while arming system (PA0)")
            else:
                alarm_triggered = 0
                alarm_source = None
                log_event(conn, "SYSTEM", "STM32 Board", "System DISARMED — LED D3 (Green) ON, D2 (Yellow) OFF.")

        # Check PIR 1 (PC7) rising edge: 0 -> 1
        if pir1 == 1 and int(prev["pir1"]) == 0:
            src = "PIR 1 (Room 1 · PC7)"
            if hw_armed == 1:
                alarm_triggered = 1
                alarm_source = src
                log_event(conn, "ALARM", src, "Motion breach detected in Room 1!")
                send_callmebot_async("ALARM: Motion detected in Room 1 (PIR 1 - PC7)")
            else:
                log_event(conn, "SENSOR", src, "Motion detected in Room 1 (system disarmed).")

        # Check PIR 2 (PC0) rising edge: 0 -> 1
        if pir2 == 1 and int(prev["pir2"]) == 0:
            src = "PIR 2 (Room 2 · PC0)"
            if hw_armed == 1:
                alarm_triggered = 1
                alarm_source = src
                log_event(conn, "ALARM", src, "Motion breach detected in Room 2!")
                send_callmebot_async("ALARM: Motion detected in Room 2 (PIR 2 - PC0)")
            else:
                log_event(conn, "SENSOR", src, "Motion detected in Room 2 (system disarmed).")

        # Check Door Reed Switch (PA0) edges: 0 -> 1 (open) and 1 -> 0 (closed)
        if door != int(prev["door"]):
            src = "Door Reed Switch (PA0)"
            if door == 1:
                if hw_armed == 1:
                    alarm_triggered = 1
                    alarm_source = src
                    log_event(conn, "ALARM", src, "Inter-room door opened while system ARMED!")
                    send_callmebot_async("ALARM: Inter-room door opened (PA0)")
                else:
                    log_event(conn, "SENSOR", src, "Inter-room door opened (system disarmed).")
            else:
                log_event(conn, "SENSOR", src, "Inter-room door closed (magnetic contact restored).")

        conn.execute(
            """
            UPDATE system_state
            SET armed = ?, led_d2 = ?, led_d3 = ?, pir1 = ?, pir2 = ?, door = ?,
                alarm_triggered = ?, alarm_source = ?, last_seen = ?
            WHERE id = 1
            """,
            (hw_armed, d2, d3, pir1, pir2, door, alarm_triggered, alarm_source, now_iso),
        )
        conn.commit()

    reply = "STATE:ARM\n" if desired_armed == 1 else "STATE:DISARM\n"
    return Response(reply, status=200, mimetype="text/plain")


# =========================================================================
# 2. WEB DASHBOARD ENDPOINTS FOR NETLIFY (HTTPS, JSON)
# =========================================================================
@app.route("/api/state", methods=["GET"])
def api_get_state():
    with get_db() as conn:
        return jsonify(build_state_payload(conn))


@app.route("/api/mode", methods=["POST"])
def api_set_mode():
    auth_err = check_panel_pin()
    if auth_err:
        return auth_err

    data = request.get_json(silent=True) or {}
    target_armed = 1 if data.get("armed") else 0

    with get_db() as conn:
        if target_armed == 0:
            conn.execute(
                "UPDATE system_state SET desired_armed = 0, alarm_triggered = 0, alarm_source = NULL WHERE id = 1"
            )
            log_event(conn, "SYSTEM", "Web Dashboard", "Command queued: DISARM (waiting for ESP-01 poll).")
        else:
            conn.execute("UPDATE system_state SET desired_armed = 1 WHERE id = 1")
            log_event(conn, "SYSTEM", "Web Dashboard", "Command queued: ARM (waiting for ESP-01 poll).")
        conn.commit()
        return jsonify(build_state_payload(conn))


@app.route("/api/alarm/reset", methods=["POST"])
def api_reset_alarm():
    auth_err = check_panel_pin()
    if auth_err:
        return auth_err

    with get_db() as conn:
        conn.execute("UPDATE system_state SET alarm_triggered = 0, alarm_source = NULL WHERE id = 1")
        log_event(conn, "SYSTEM", "Web Dashboard", "Active alarm acknowledged and reset.")
        conn.commit()
        return jsonify(build_state_payload(conn))


@app.route("/api/events", methods=["DELETE"])
def api_clear_events():
    auth_err = check_panel_pin()
    if auth_err:
        return auth_err

    with get_db() as conn:
        conn.execute("DELETE FROM event_logs")
        conn.commit()
        return jsonify(build_state_payload(conn))


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)