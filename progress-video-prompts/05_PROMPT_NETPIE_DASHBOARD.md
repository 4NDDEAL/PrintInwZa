# 05_PROMPT_NETPIE_DASHBOARD.md — NETPIE2020 setup, dashboard, MQTT monitor tool

> **How to use:** open a NEW chat, attach/paste `01_CONTRACT.md` first, then paste everything below the line.
> Owner: UI/UX & Dashboard Developer. Can be done in parallel with firmware — it does not need hardware
> (the monitor tool can publish fake data to test the dashboard).
> If the AI has web access, tell it: "verify NETPIE2020 UI names and ports on docs.netpie.io before answering".

---

You are an IoT cloud/dashboard engineer who knows **NETPIE2020** (portal.netpie.io, NECTEC). Using the attached
**01_CONTRACT.md** as the binding spec, produce everything the dashboard owner needs, in ONE response.
NETPIE2020 only — ignore the old NETPIE (microgear) API, it no longer works. If you are unsure about an exact UI label
or limit, say "verify:" next to it instead of guessing confidently.

## Deliverables
### A. `cloud/netpie_setup.md` (Thai, step-by-step with what to click)
1. Create Project `smart-fridge-guard` → create Device `fridge-gw` → where to copy Client ID / Token / Secret
   (and warn: never commit them, they go in `secrets.h`).
2. Create a **second** device `dashboard-viewer` (or explain whether Freeboard needs one) and why separating
   credentials is good practice.
3. Device **Shadow Schema**: paste-ready JSON (`cloud/netpie_shadow_schema.json`) declaring every field in contract §7
   with correct types, `feed` enabled for numeric fields (t_air, t_food, vib, room_t, room_h, door_open_s, pdr_a,
   pdr_b, rssi, buf), and sensible `operation`/transform if useful. Explain how Feed storage = "raw data uploaded to
   cloud storage" (requirement M5) and how to export/read it back (REST API / feed view).
4. How to watch live shadow updates in the portal to confirm the gateway works (the step that proves "→ cloud").
5. NETPIE free-tier limits relevant to publishing every 3 s (messages/day, feed retention) — mark `verify:` if unsure,
   and suggest a safe `PUBLISH_INTERVAL_MS`.

### B. `cloud/dashboard_setup.md` (Thai) + Freeboard layout
Design a clean, **video-friendly** NETPIE Freeboard dashboard (UX score: clear and well-organised), 3 panes:
- **Pane 1 "ตู้เย็นตอนนี้" (Now)**: big gauges `t_food`, `t_air` (0–15 °C, red zone > 8); indicators: Door (open = red),
  Compressor (on = green), Fan (on = blue), Person near (PIR); text `door_open_s`; text "AI: Predicted recovery" showing
  `pred_recovery_s` or "model not deployed (phase 2)" when −1.
- **Pane 2 "กราฟย้อนหลัง" (History)**: feed charts for t_food + t_air (one chart), vib, room_t/room_h.
- **Pane 3 "สุขภาพระบบ" (System health)**: Node A age, Node B age (green < 5 s, red > 30 s), `seq_a`, `seq_b`,
  `pdr_a`, `pdr_b`, `buf` (store-and-forward), `rssi`, `uptime_s`, `fw`, last `alert` text.
  (These prove 2 physical nodes are identified separately → Scalability 3 pts.)
- Buttons: "Fan ON 30 s" / "Fan OFF" / "Test alert" publishing to `@msg/fridge/cmd` per contract.
For every widget give: widget type, title, exact datasource expression (e.g. `datasources["fridge"]["shadow"]["t_food"]`
— mark `verify:` for syntax you are not 100 % sure of), units, min/max, colours. Give JS snippets for value→text
formatting (e.g. age → "online/offline", −1 → "phase 2").

### C. `tools/mqtt_monitor.py` (Python 3.10+, `paho-mqtt` 2.x)
CLI tool used in the video and for metrics:
- Reads `NETPIE_CLIENT_ID/TOKEN/SECRET` from env vars or a `.env` file (git-ignored) — never hard-coded.
  Must use a **different** NETPIE device than the gateway (same client id kicks the gateway offline — explain this).
- Connects with TLS to mqtt.netpie.io:8883, subscribes to `@msg/fridge/#` and shadow update notifications
  (explain which `@shadow/...` / `@private/...` topic gives shadow changes in NETPIE2020, mark `verify:`).
- Pretty, colour terminal output: one line per update showing time, door/temp/comp/fan, `seq_a`/`seq_b`,
  and **latency = now − ts (ms)**.
- `--csv out.csv` logs every update (for metrics: latency, PDR, uptime), `--stats` prints mean/min/max latency on exit.
- `--simulate` mode: publishes fake shadow data in the contract format every 2 s (door opens every 20 s, temps drift)
  so the dashboard can be built and tested **before** the hardware works. Clearly labelled SIMULATED in output.
- `--cmd '{"fan":1,"duration_s":30}'` sends one command to `@msg/fridge/cmd` and exits.
- `requirements.txt` + Thai usage section.

### D. Discord
`cloud/discord_setup.md` (Thai): create a server channel `#fridge-alerts`, create webhook, where the URL goes
(`secrets.h` only), and a suggested message format with emoji + severity + time + value, e.g.
`🚨 [DOOR_LEFT_OPEN] ประตูตู้เย็นเปิดค้าง 62 วินาที • t_food 7.9°C • 14:32:05`.
Include a `curl` command to test the webhook from a PC.

## Constraints
- Contract field names exactly; don't rename.
- Thai explanations, English code. Complete files only. List assumptions at the end.
