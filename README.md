# Smart Home Alarm System (STM32 + ESP-01 + Web Dashboard)
#### Video Demo: https://youtube.com/shorts/3FvUfdePJkI

## Description

**Smart Home Alarm System** is a full-stack IoT security solution combining custom embedded hardware with a real-time web control panel. Built around an **STM32L476RGT6** microcontroller on a custom-designed and soldered PCB, an **ESP-01 (ESP8266)** Wi-Fi module, a **Python/Flask** relay server with **SQLite**, and a responsive **HTML/CSS/JavaScript** dashboard on **Netlify**, the system enables remote arming, live zone monitoring, event logging, and instant Telegram intrusion alerts.

The physical board monitors a miniature two-room house through three GPIO inputs:
- **PIR 1 (`PC7`)**: Passive infrared motion sensor covering **Room 1**.
- **PIR 2 (`PC0`)**: Passive infrared motion sensor covering **Room 2**.
- **Magnetic Reed Switch (`PA0`)**: Inter-room door sensor (external 3.3 V pull-up; `1` = open, `0` = closed).

Two onboard LEDs indicate status locally and remain mutually exclusive in steady state:
- **Yellow LED D2 (`PA7`)**: ON when **ARMED**.
- **Green LED D3 (`PA6`)**: ON when **DISARMED**.

The web dashboard presents an interactive SVG floor plan of the two rooms and the hinged inter-room door, **ARM/DISARM** controls that physically toggle `D2` and `D3`, live GPIO indicators, a timestamped event log, and an online heartbeat badge. A built-in **Demo Mode** simulates the STM32 board, sensor triggers, and network latency so the interface can be tested without physical hardware.

---

## System Architecture

Because Netlify serves pages over **HTTPS** while stock **ESP-01 AT firmware** reliably handles plain **HTTP (port 80)**, the system uses a three-tier relay architecture:
[STM32L476RGT6 PCB] <-- USART1 (115200 bps, AT) --> [ESP-01 Wi-Fi]
                                                          |
                    (1) HTTP Port 80 POST /hw/sync        | (2) HTTP GET Alert
                        Reply: STATE:ARM / STATE:DISARM   |     (CallMeBot API)
                                                          v
                                    [Flask + SQLite Relay Server]
                                                          ^
                                    HTTPS Port 443 (/api/* JSON + CORS)
                                                          |
                                    [Netlify Web Dashboard]

Every 2.5 seconds—and immediately upon any sensor change—the STM32 posts all five GPIO states to `/hw/sync`. The Flask backend logs signal edges in SQLite, updates the online heartbeat, and returns a plain-text command (`STATE:ARM` or `STATE:DISARM`). The Netlify frontend polls `/api/state` over HTTPS and sends PIN-protected control commands. When breached while armed, the STM32 sends a Telegram alert via **CallMeBot** with a 15-second cooldown.

---

## File Structure

### Root
- **`README.md`**: Documentation, architecture overview, design choices, and setup instructions.
- **`.gitignore`**: Excludes secrets (`backend/.env`, `firmware/Core/Inc/secrets.h`), local databases (`alarm.db`), and large STM32 build/HAL directories.
- **`netlify.toml`**: Configures Netlify to publish `frontend/` directly with zero build step.

### Frontend (`frontend/` — Netlify)
- **`frontend/index.html`**: Dashboard layout with the interactive SVG floor plan, ARM/DISARM controls, LED D2/D3 mirrors, live GPIO badges, event log, Demo simulator, and Live settings modal.
- **`frontend/styles.css`**: Responsive dark theme, LED glow states, pulsing breach alerts, and smooth door rotation animations.
- **`frontend/mockEngine.js`**: Browser-based STM32 simulator replicating 3.5-second PIR pulses, door toggling, 550 ms polling delay, and offline recovery.
- **`frontend/api.js`**: Communication adapter routing requests between `MockAlarmEngine` and the HTTPS Flask API while storing the backend URL and optional PIN in `localStorage`.
- **`frontend/app.js`**: UI controller handling polling, SVG zone updates, safe event log rendering, and floor plan click triggers.

### Backend (`backend/` — Flask + SQLite)
- **`backend/app.py`**: Exposes `/hw/sync` (plain-text, `DEVICE_KEY`-authenticated) for ESP-01 and `/api/state`, `/api/mode`, `/api/alarm/reset`, and `/api/events` (JSON + CORS, `PANEL_PIN`-protected) for Netlify, with server-side edge detection.
- **`backend/schema.sql`**: Defines `system_state` (single-row snapshot) and `event_logs` (capped at 100 entries).
- **`backend/requirements.txt`** & **`backend/.env.example`**: Python dependencies and environment variable template.

### Firmware (`firmware/` — C for STM32L476RGT6)
- **`firmware/Smart_dom.ioc`**: STM32CubeMX pinout and `USART1` (115200 bps) setup.
- **`firmware/Core/Inc/secrets.example.h`**: Credential template for Wi-Fi, backend host, device key, and CallMeBot username (copied locally to `secrets.h`).
- **`firmware/Core/Inc/esp01.h`** & **`Core/Src/esp01.c`**: Timeout-resilient AT driver managing UART overrun (`ORE`) recovery, TCP framing, a 1024-byte RX buffer, and line-ending token parsing.
- **`firmware/Core/Inc/alarm_system.h`** & **`Core/Src/alarm_system.c`**: Core state machine handling mutually exclusive LEDs, 60 ms reed switch debouncing, immediate sync on sensor transitions, Wi-Fi auto-reconnect, and cooldown-protected Telegram alerts.
- **`firmware/Core/Src/main.c`**: Peripheral initialization delegating execution to `AlarmSystem_Init(&huart1)` and `AlarmSystem_Task()`.

---

## Design Choices

1. **Dual-Protocol Flask Relay vs. Direct Netlify Functions**: Netlify enforces modern TLS 1.2/1.3, which factory ESP-01 AT firmware cannot reliably negotiate, while browsers block insecure HTTP requests (*Mixed Content*). Hosting a Flask relay on PythonAnywhere with *Force HTTPS* disabled allows Netlify to use HTTPS (443) and ESP-01 to use plain HTTP (80).
2. **Plain-Text `/hw/sync` vs. JSON Parsing in C**: Merging telemetry uploads and command polling into one endpoint with URL query parameters and a minimal text reply (`STATE:ARM`/`STATE:DISARM`) halves TCP overhead, keeps memory footprint low, and reduces parsing to `strstr()`.
3. **1024-Byte RX Buffer & Line-Ending Parsing**: Hardware testing revealed PythonAnywhere HTTP headers plus ESP-01 `+IPD` framing exceeded 512 bytes, while scanning every byte risked UART Overrun Errors (`ORE`) at 115200 bps. Expanding the buffer to 1024 bytes and parsing only on `\n` or `>` made remote arming deterministic.
4. **Direct CallMeBot Alerts from STM32**: Free PythonAnywhere plans restrict outbound HTTP traffic to external APIs. Dispatching CallMeBot alerts directly from the STM32 ensures zero-cost Telegram delivery while isolating credentials in `secrets.h`.
5. **Adapter Pattern & Vanilla SVG**: Decoupling `api.js` from `app.js` enabled a drop-in `mockEngine.js` with zero duplicated rendering code. Vanilla JS and inline SVG avoided bundler complexity and simplified room and door animations.


## How to Run & Deploy

1. **Frontend**: Open `frontend/index.html` directly in any browser to test **Demo Mode**, or deploy `frontend/` to Netlify.
2. **Backend**: In `backend/`, install `requirements.txt`, copy `.env.example` to `.env` with your `DEVICE_KEY` and `PANEL_PIN`, and run `python app.py` (or deploy via WSGI on PythonAnywhere with *Force HTTPS* disabled).
3. **Firmware**: Open `firmware/` in STM32CubeIDE, copy `secrets.example.h` to `secrets.h`, enter your 2.4 GHz Wi-Fi and server settings, flash via ST-Link, then switch the Netlify dashboard to **Live Hardware** and enter your HTTPS backend URL.

---

## Academic Honesty & Credits

All application logic, custom PCB integration, SVG visualization, simulator, Flask API, and STM32 firmware modules were authored for this CS50x Final Project. External tools and services used: **STM32Cube HAL & CubeMX** (STMicroelectronics), **Espressif ESP8266 AT Firmware**, **Flask / Flask-CORS / python-dotenv**, **CallMeBot API**, **Netlify**, and **PythonAnywhere**.
