<div align="center">

# ego-link-ux-prototype

<p>
  <a href="README.md">简体中文</a> · <a href="README.en.md"><b>English</b></a>
</p>

<p>
  <img src="https://img.shields.io/badge/Status-Coursework%20%7C%20%E5%AE%9E%E9%AA%8C%E7%8F%AD%E5%9C%A8%E7%A0%94-8957e5?style=flat-square" alt="Status: Coursework" />
  <img src="https://img.shields.io/badge/Board-ESP32--S3--EYE-e7352c?style=flat-square&logo=espressif&logoColor=white" alt="ESP32-S3-EYE" />
  <img src="https://img.shields.io/badge/Class-25IFIEC-1f6feb?style=flat-square" alt="25IFIEC" />
  <img src="https://img.shields.io/badge/License-MIT-6e7681?style=flat-square" alt="License MIT" />
</p>

<p><b>Ego Link · AI Interaction Prototype (ESP32-S3-EYE → Server → Web Minimal Loop)</b><br/>
Coursework project for <i>AI Interaction Prototyping &amp; UX Design</i> (S2 Experimental Class · 18 weeks × 4 hrs), evolving the <b>Ego Link wearable smart terminal</b> week by week.</p>

</div>

> [!NOTE]
> **Maintenance Status: Active Coursework (25IFIEC)** — Ongoing semester coursework project for the Class of 2025 Smart Creator Experimental Class, updated incrementally during the term.

---

## 📌 Overview & Interaction Loop

Wires an **ESP32-S3-EYE** board, a server, and a web page into an end-to-end **working interaction loop**:

```text
┌─────────────────────┐        ┌──────────────────┐        ┌─────────────────┐
│  ESP32-S3-EYE       │        │  Server          │        │  Web page       │
│  On-board capture   │ ─────► │  Receive · store │ ─────► │  Control and    │
│  and feedback       │  serial│  · query         │  HTTP  │  status display │
│  (camera + IMU +    │ network│  (student VPS    │        │                 │
│   LCD + microphone) │        │   role)          │        │                 │
└─────────────────────┘        └──────────────────┘        └─────────────────┘
```

The course progresses through **6 units across 18 weeks**, one theme per unit and one verifiable increment per week.

---

## 🎯 Six-Unit Progress

| Unit | Weeks | Theme | Status |
| :---: | :---: | :--- | :--- |
| 1 | 1–3 | Minimal interaction loop and device feedback | ✅ **Weeks 1–3 accepted** |
| 2 | 4–6 | Natural-language and voice task interaction | ✅ **Weeks 4–6 done** (voice loop, clarify/stop) |
| 3 | 7–9 | Visual perception and event feedback | ✅ **Weeks 7–9 done** (on-demand snapshot, vision feedback, proactive ask) |
| 4 | 10–12 | Multi-source state and proactive interaction | ✅ **Weeks 10–12 done** (five states, context, preference rollback) |
| 5 | 13–15 | Device-cloud collaboration and failure recovery | ✅ **Weeks 13–15 done** (routing, offline backfill, dedup/expiry) |
| 6 | 16–18 | Technical experience testing and prototype iteration | ✅ **Weeks 16–18 done** (metrics, migration, acceptance) |

> Each week ships an independent commit plus a self-check script. Hardware and external-service
> dependencies are listed as **pending verification** in the weekly notes — simulations are never
> reported as physical acceptance.

---

## 🧩 Later-Phase Features (Weeks 5–18)

| Week | Feature | Page | Main APIs |
| :---: | :--- | :--- | :--- |
| 5 | Push-to-talk → ASR → task → TTS (four stages) | Voice | `/api/voice/ask`, `/api/voice/transcript`, `/api/voice/capabilities` |
| 6 | Clarify / re-enter / stop; late results isolated | Voice, NL | `/api/voice/task`, `/api/voice/stop`, `/api/task-log` |
| 7 | On-demand snapshot (four states, retention, replay tag) | Snapshot | `/api/snapshot`, `/api/snapshot/{id}.jpg` |
| 8 | Vision feedback (score semantics, rejection, correction) | Snapshot | `/api/vision/analyze`, `/api/vision/correct` |
| 9 | Vision event → proactive ask (confirm/ignore/cooldown) | Prompts | `/api/prompts`, `/api/test-run` |
| 10 | Multi-source five states (not attempted / fresh / stale / no_fix / failed) | Sources | `/api/sources`, `/api/source-event` |
| 11 | Three-layer context (observation → derived → decision) | Sources | `/api/context` |
| 12 | Explicit preferences with version rollback | Prompts | `/api/preferences` |
| 13 | Capability routing and run-location inventory | Capabilities | `/api/capabilities`, `/api/device-inference` |
| 14 | Offline notice and backfill (outbox states) | Offline | `/api/link`, `/api/outbox` |
| 15 | Event dedup, command expiry, cancel priority | — | `/api/event`, `/api/events` |
| 16 | UX metrics, two-round comparison, T12 logging | Metrics | `/api/metrics`, `/api/tests/compare`, `/api/user-tests` |
| 17 | Metric-definition fixes + migration module | — | `migration/confirm-cancel.js` |
| 18 | On-site acceptance checklist and merged report | Metrics | `/api/acceptance` |

**Run-location policy**: ASR/TTS default to the browser (Web Speech); model calls (LLM/ASR/TTS/vision)
are server-side adapters whose keys come only from env vars (`EYE_LLM_*` / `EYE_ASR_*` /
`EYE_TTS_*` / `EYE_VISION_*`). When unconfigured the API honestly returns “unavailable”.

---

## 🧰 Hardware & Tech Stack

| Item | Specification |
| :--- | :--- |
| Development board | **ESP32-S3-EYE** |
| MCU | ESP32-S3-WROOM-1-**N8R8** (8 MB Flash / 8 MB PSRAM) |
| Camera | **OV2640** |
| Display | **ST7789** 240×240 LCD |
| Motion sensor | **QMA6100P** 6-axis IMU |
| Audio / Storage | On-board microphone / microSD |
| Serial port | **COM4** (ESP32-S3 native USB serial, VID:PID = `303A:1001`) |

### Layered Stack

| Layer | Implementation |
| :--- | :--- |
| Board | PlatformIO + Arduino/ESP32-S3 |
| Server | **Python stdlib `http.server`** (`ThreadingHTTPServer`, zero third-party dependencies — runs on any classroom machine) |
| Frontend | Plain HTML / JS (served from `web/`) |
| Helper tooling | Node.js — `imu-monitor` (`serialport` + `ws` for serial monitoring and live push) |

### `package.json` Scripts (`imu-monitor`)

| Script | Purpose |
| :--- | :--- |
| `npm start` | Start the serial monitoring service |
| `npm run ports` | List available serial ports |
| `npm run test` | Run tests |
| `npm run firmware:build` | Build firmware |
| `npm run firmware:flash` | Flash firmware |
| `npm run firmware:monitor` | Monitor serial port |
| `npm run wifi:set` | Configure Wi-Fi |

---

## 🚀 Quick Start

### 1. Board (PlatformIO)

```bash
cd board
cp src/secrets.example.h src/secrets.h   # First run: fill in Wi-Fi & server address
pio run -t upload -t monitor
```

> `secrets.h` is gitignored and never committed — credentials remain strictly local.

### 2. Server + Web Page

```bash
python server/app.py                     # Listens on 0.0.0.0:8000 and serves web/
```

Open `http://<your-ip>:8000/` in a browser to view sensor data and controls.

---

## 📁 Directory Structure & Weekly Records

| Directory | Purpose |
| :--- | :--- |
| `board/` | Board application (PlatformIO + Arduino/ESP32-S3) |
| `server/` | Receive + store + query service (student VPS role) |
| `web/` | Control and status pages |
| `docs/` | Weekly reports, acceptance logs, API and board notes |
| `firmware/`, `public/`, `scripts/`, `test/` | Firmware, static assets, helper scripts, and tests |
| `migration/` | Dependency-free confirm/cancel/cooldown module for personal-project migration |

### Weekly Acceptance & Supplementary Docs

| Week | Record |
| :---: | :--- |
| Week 1 | [`docs/week-01-验收记录.md`](docs/week-01-验收记录.md) |
| Week 2 | [`docs/week-02-验收记录.md`](docs/week-02-验收记录.md) |
| Week 3 | [`docs/week-03-验收记录.md`](docs/week-03-验收记录.md) |
| Week 4 | [`docs/week-04-验收记录.md`](docs/week-04-验收记录.md) |
| Weeks 5—6 | [`week5-voice-link.md`](docs/week5-voice-link.md) · [`week6-task-control.md`](docs/week6-task-control.md) |
| Weeks 7—9 | [`week7-snapshot.md`](docs/week7-snapshot.md) · [`week8-vision-feedback.md`](docs/week8-vision-feedback.md) · [`week9-proactive.md`](docs/week9-proactive.md) |
| Weeks 10—12 | [`week10-multisource.md`](docs/week10-multisource.md) · [`week11-context.md`](docs/week11-context.md) · [`week12-preference.md`](docs/week12-preference.md) |
| Weeks 13—15 | [`week13-capability.md`](docs/week13-capability.md) · [`week14-offline.md`](docs/week14-offline.md) · [`week15-dedup-expiry.md`](docs/week15-dedup-expiry.md) |
| Weeks 16—18 | [`week16-ux-metrics.md`](docs/week16-ux-metrics.md) · [`week17-improvement-migration.md`](docs/week17-improvement-migration.md) · [`week18-acceptance.md`](docs/week18-acceptance.md) |
| Merged report | [`report-合并测试报告.md`](docs/report-合并测试报告.md) (results, contribution index, pending items) |

- [`docs/imu-monitor-README.md`](docs/imu-monitor-README.md) — IMU monitoring notes
- [`docs/week2-remote-collect.md`](docs/week2-remote-collect.md) — Week 2 remote collection
- [`docs/week3-button-feedback.md`](docs/week3-button-feedback.md) — Week 3 button feedback
- [`docs/经验总结-ESP32-S3-EYE.md`](docs/经验总结-ESP32-S3-EYE.md) — board pitfalls & lessons
- [`migration/README.md`](migration/README.md) — migration module (confirm/cancel/cooldown)
- [`ASSIGNMENT.md`](ASSIGNMENT.md) · [`INTEGRATION.md`](INTEGRATION.md) — assignment specs & integration notes

---

## 📝 Commit & Safety Conventions

- **One commit per week**: `Finish task → Pass in-class check → Commit → Next week`, formatted as `feat(w0N): <short description>`.
- **Privacy & security**: Keys, passwords, and real locations never enter code, screenshots, or reports; the camera captures only on explicit request/event.
- **Honest verification**: Unverified capabilities are never marked "passed"; simulated or replayed results are explicitly labelled.

---

<sub>Course page: https://ai.openkub.com/courses/ai-interaction-ux/ · License: <a href="LICENSE">MIT</a></sub>
