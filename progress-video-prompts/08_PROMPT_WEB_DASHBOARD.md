# 08_PROMPT_WEB_DASHBOARD.md — Custom Web Dashboard (สำหรับสั่ง Antigravity)

> **ใครใช้:** วนัชพร (UI/UX & Dashboard)
> **ทำไมต้องมี:** NETPIE Freeboard (ไฟล์ 05) ได้ UX ประมาณ 2/3 คะแนน ส่วนเว็บของเราเองที่ดูดีและใช้ง่ายลุ้น 3/3 ได้
> และยังใช้เป็นภาพหลักในวิดีโอ checkpoint / final ได้
> **ลำดับแนะนำ:** ทำ Freeboard (05) ให้ใช้ได้ก่อนเป็นตัวสำรอง แล้วค่อยทำเว็บนี้
>
> **วิธีสั่ง Antigravity:** เปิดโฟลเดอร์ repo → แชต agent ใหม่ → พิมพ์
> `Read progress-video-prompts/01_CONTRACT.md and progress-video-prompts/08_PROMPT_WEB_DASHBOARD.md, then build it in web/ following the plan section by section. Stop after each phase and show me.`

---

You are a senior frontend engineer and product designer. Build the web dashboard for **Smart Fridge Guard**
(spec: `01_CONTRACT.md` in this repo — field names in §7 are binding). Work in `web/`. Work in phases and stop
after each phase so the user can run it.

## 1. Users and job of the page
- **Primary user:** the fridge owner, on a phone, glancing for 3 seconds: "Is my fridge OK right now?"
- **Secondary:** the team / examiner during a demo on a laptop: "Is data flowing? Are both nodes alive? Can I control the fan?"
- The page answers, in this order: **1) Is it OK? 2) What is happening now? 3) What happened before? 4) Is the system healthy?**

## 2. Tech stack (keep it simple and free)
- **Vite + React + TypeScript + Tailwind CSS**, charts with **Recharts**, MQTT with **mqtt.js** (browser build, WebSocket).
- Deploy as a static site to **GitHub Pages or Vercel** (needs a public link for the video/report).
- No backend server in Phase 1–3.

## 3. Data sources (NETPIE2020)
- **Live:** MQTT over **secure WebSocket** to NETPIE2020 (`wss://mqtt.netpie.io:443/mqtt` — **verify** on docs.netpie.io).
  Subscribe to shadow updates of the gateway device and `@msg/fridge/event`. Publish commands to `@msg/fridge/cmd`.
- **History:** NETPIE2020 Feed REST API for the last 1/6/24 h (**verify** endpoint + auth header on docs.netpie.io).
- **Credentials:** use a **separate NETPIE device** (`dashboard-viewer`) — never the gateway's (same client id kicks the
  gateway offline). Read them from `.env.local` (`VITE_NETPIE_CLIENT_ID`, `VITE_NETPIE_TOKEN`, `VITE_NETPIE_SECRET`,
  `VITE_GATEWAY_DEVICE_ID`), and put `.env.local` in `.gitignore`. Add a README note in Thai: browser apps cannot truly hide
  credentials; a viewer device with minimal rights limits the damage; Phase 4 could add a small proxy.
- **Mock mode:** `VITE_MOCK=1` (or `?mock=1` in the URL) generates fake data in the contract format (door opens every 20 s,
  temps drift, compressor cycles) so the UI can be built **before hardware works**. Show a visible "MOCK DATA" badge.

Put all data access behind one module `src/data/fridgeClient.ts` that exposes
`subscribe(onShadow, onEvent)`, `getHistory(range)`, `sendCommand(cmd)`, `connectionState`, so mock and real share the UI.

## 4. Information architecture (one page, mobile-first)

```
┌──────────────────────────────────────────────┐
│ Smart Fridge Guard        ● Live  (12:04:31) │  header: connection state, last update time
├──────────────────────────────────────────────┤
│ [ STATUS HERO ]                              │  big card, colour = overall state
│  ✅ ตู้เย็นปกติ  / ⚠️ ประตูเปิด 0:42 / 🚨 ผิดปกติ │
│  t_food 4.8°C   t_air 5.3°C                  │
├──────────────┬───────────────┬───────────────┤
│ Door         │ Compressor    │ Fan           │  state tiles with icon + duration
│ Closed 12 m  │ Running 8 m   │ Off  [Turn on]│
├──────────────┴───────────────┴───────────────┤
│ AI prediction: recovery in — (phase 2)       │  shows pred_recovery_s; -1 => "model not deployed yet"
├──────────────────────────────────────────────┤
│ Temperature chart  [1h | 6h | 24h]           │  t_food + t_air lines, 8 °C danger band,
│                                              │  door-open periods shaded on the chart
├──────────────────────────────────────────────┤
│ Room: 29.5°C 61%   Person near: no           │
├──────────────────────────────────────────────┤
│ Event timeline (last 20)                     │  door open/close, alerts, fan commands
├──────────────────────────────────────────────┤
│ System health (collapsible, open in demo)    │  Node A / Node B cards: online dot, age, seq,
│                                              │  PDR %, tx fails · Gateway: rssi, uptime, fw, buffer
└──────────────────────────────────────────────┘
```

### Overall status logic (single function `deriveStatus(shadow)`, unit-tested)
| State | Condition | Colour |
|---|---|---|
| `ALERT` | `alert` non-empty, or `t_food > 8`, or any node age > 30 s | red |
| `WARNING` | door open, or `t_food` 6–8 °C | amber |
| `OK` | otherwise | green |
| `NO DATA` | no shadow for > 15 s | grey |

## 5. Visual design
- Clean, light theme + dark mode (follow system). Cool palette (fridge = blue/teal) with semantic green/amber/red only for status.
- Big readable numbers (tabular figures), Thai + English labels (Thai primary). Font: **IBM Plex Sans Thai** or **Noto Sans Thai** (Google Fonts).
- Phone width 360 px first; laptop = 2-column grid (status + tiles left, charts + timeline right).
- Smooth value transitions, a short highlight flash when a value changes (helps the video show "live").
- Accessibility: colour is never the only signal (icon + text), contrast AA, buttons ≥ 44 px.
- Fan control: confirm duration (30 s / 2 min / 5 min), show "sending… → confirmed" from the next shadow `fan` value, disable while pending.

## 6. Demo / metrics extras (help Testing & Analysis score)
- Every incoming shadow: compute **latency = now − ts** (ms); show the last value + rolling mean/min/max in System health.
- "Export CSV" button: downloads received updates (time, ts, latency, all fields) for the report.
- Per-node "last seq" so the video can show the same `seq` as the serial monitor.

## 7. Phases (stop after each one)
1. **Scaffold + mock:** project, Tailwind, `fridgeClient` mock, status hero + tiles. `npm run dev` works with `?mock=1`.
2. **Live MQTT:** real NETPIE WebSocket connection, reconnect with backoff, connection badge, event timeline, fan command.
3. **History + health:** feed API charts with range switch, door-open shading, System health, latency stats, CSV export.
4. **Polish + deploy:** dark mode, responsive check at 360 / 768 / 1280 px, GitHub Pages/Vercel deploy guide (Thai), README with screenshots.

## 8. Acceptance checklist
- [ ] Works with mock data with no credentials
- [ ] With real data: opening the fridge door turns the hero amber within ~3 s
- [ ] Node A and Node B shown separately with online/offline
- [ ] Fan button changes the real fan, with confirmation
- [ ] No secrets in git (`git status` clean of `.env.local`)
- [ ] `deriveStatus` has unit tests (Vitest)
- [ ] Public URL works on a phone

## Output rules
English code/comments, Thai explanations. Complete files. Mark anything about NETPIE you could not verify with `verify:`.
List assumptions at the end of each phase.
