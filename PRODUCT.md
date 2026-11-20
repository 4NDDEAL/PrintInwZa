> **อัปเดต: โปรเจกต์ย้ายมาใช้ Blynk แล้ว** คู่มือตั้งค่าปัจจุบันอยู่ใน `cloud/blynk_setup.md` เนื้อหา NETPIE ด้านล่างเป็นเอกสารเดิม ไม่ใช้กับเฟิร์มแวร์ปัจจุบัน

# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Vite + React + TypeScript + Tailwind CSS + Recharts + mqtt.js + Vitest (in `web/`), targeting static deployment on Vercel (primary) and GitHub Pages.

## Users

- **Primary user:** Fridge owner checking on a phone (360px+) for a 3-second glance: "Is my fridge OK right now?"
- **Secondary user:** Project team (team PrintInwza067) and course examiner during a laptop live demo and checkpoint video: verifying end-to-end telemetry (`Node A / Node B -> ESP32 Gateway -> NETPIE2020 -> Dashboard`), node liveness, latency/PDR metrics, and manual fan actuation.

## Product Purpose

**Smart Fridge Guard** (ตู้เย็นเฝ้าระวังด้วย AI) provides real-time cold-chain health monitoring, door/compressor/fan telemetry, historical temperature & door-event charting, and remote fan control for an ESP32-based embedded sensor network connected via NETPIE2020.

## Positioning

A purpose-built operational dashboard adhering strictly to the shared system contract (`01_CONTRACT.md` §7):
- Separates physical sensor nodes (**Node A** inside fridge: `t_air`, `t_food`, `light`, `fan`; **Node B** beside fridge: `vib`, `comp`, `door`, `door_open_s`) and **Gateway** (`room_t`, `room_h`, `pir`, `rssi`, `uptime_s`, `fw`, `buf`, `pdr_a`, `pdr_b`, `seq_a`, `seq_b`, `age_a_s`, `age_b_s`) to demonstrate multi-node scalability and quantitative networking metrics.
- Works seamlessly offline/pre-hardware via deterministic & interactive simulation (`VITE_MOCK=1` / `?mock=1` or automatic demo fallback when unconfigured) and switches cleanly to live NETPIE2020 MQTT-over-WSS + Feed REST API when credentials are supplied.

## Operating Context

- **Mobile quick-check (360px):** Glanced at briefly in home or lab lighting; must immediately answer 1) Is it OK? 2) What is happening now? 3) What happened before? 4) Is the system healthy?
- **Laptop demo & checkpoint video (1280px+):** Side-by-side with serial monitors (`[A]`, `[B]`, `[GW]`), showing matching `seq_a`/`seq_b` counters, immediate (< 3 s) amber transition when the fridge door opens, real-time fan command confirmation (`sending... -> confirmed`), live latency (`now - ts`), and CSV export for lab analysis.

## Capabilities and Constraints

- **Binding telemetry fields (`01_CONTRACT.md` §7):** `t_air`, `t_food`, `light`, `door`, `door_open_s`, `vib`, `comp`, `fan`, `room_t`, `room_h`, `pir`, `pred_recovery_s` (`-1` => Phase 2 model not deployed yet), `anomaly`, `alert`, `seq_a`, `seq_b`, `age_a_s`, `age_b_s`, `tx_fail_a`, `tx_fail_b`, `pdr_a`, `pdr_b`, `buf`, `rssi`, `uptime_s`, `fw`, `ts`.
- **Single-source status logic (`deriveStatus(shadow)`):**
  - `ALERT` (red): `alert` non-empty, or `t_food > 8`, or `age_a_s > 30`, or `age_b_s > 30`.
  - `WARNING` (amber): `door === 1`, or `t_food` in `6..8` °C.
  - `OK` (green): otherwise.
  - `NO DATA` (grey): no shadow received for > 15 s (or null shadow).
- **NETPIE2020 browser client:** Uses dedicated `dashboard-viewer` device credentials via `.env.local` (never gateway credentials, never committed to git).
- **Phase 2 honesty:** `pred_recovery_s === -1` clearly indicates Phase 2 AI model is not deployed yet; never fabricated.
- **Language & typography:** Thai primary UI labels with English technical/telemetry identifiers; tabular numerals (`tabular-nums`); light + dark theme following system preference (with manual override toggle).

## Brand Commitments

- **Name:** Smart Fridge Guard (ตู้เย็นเฝ้าระวังด้วย AI)
- **Visual constraints from spec (`08_PROMPT_WEB_DASHBOARD.md`):** Clean light theme + dark mode; cool fridge-inspired neutral/blue-teal palette with semantic green/amber/red strictly reserved for operational status; ≥ 44px touch targets; AA+ contrast; no violet/lavender accents (`design-taste-frontend` rule).

## Evidence on Hand

- Canonical protocol and cloud payload contract in `progress-video-prompts/01_CONTRACT.md`
- Detailed dashboard specification in `progress-video-prompts/08_PROMPT_WEB_DASHBOARD.md`
- Existing Node A firmware in `firmware/node_a/` (`node_a.ino`, `config.h`, `espnow_protocol.h`)

## Product Principles

1. **Three-second clarity first:** Overall status (`OK` / `WARNING` / `ALERT` / `NO DATA`) and core food/air temperatures dominate the top viewport without clutter.
2. **State is never color-only:** Every status, door/compressor/fan indicator, and node health state pairs semantic color with an explicit icon and Thai/English label.
3. **Verifiable live proof:** Value changes flash subtly, `seq_a`/`seq_b` align with serial logs, latency (`now - ts`) is tracked continuously, and fan commands confirm via actual returning shadow state.
4. **Resilient fallback:** Mock simulation runs identically through the unified `fridgeClient.ts` interface with a clear `MOCK DATA` indicator when hardware/credentials are absent.

## Accessibility & Inclusion

- WCAG AA minimum contrast across light and dark modes (≥ 4.5:1 body, ≥ 3:1 large text).
- Interactive buttons and controls ≥ 44px height (`min-h-[44px]`).
- Full keyboard navigation, visible focus rings, and `prefers-reduced-motion` support.
