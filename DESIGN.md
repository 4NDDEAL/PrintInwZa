---
name: Smart Fridge Guard
description: High-precision Arctic cold-chain telemetry dashboard for ESP32 sensor nodes and NETPIE2020
colors:
  arctic-cyan: "#0e7490"
  arctic-cyan-hover: "#0b5d74"
  arctic-cyan-bright: "#22d3ee"
  arctic-cyan-tint: "#e0f2f7"
  frost-ground: "#f3f6f8"
  frost-surface: "#ffffff"
  frost-inset: "#eaf0f4"
  frost-border: "#d4dfe7"
  slate-ink: "#0f172a"
  slate-secondary: "#475569"
  night-ground: "#0b1117"
  night-surface: "#121a22"
  night-inset: "#18232e"
  night-border: "#243240"
  status-ok: "#047857"
  status-warn: "#b45309"
  status-alert: "#b91c1c"
  status-nodata: "#475569"
typography:
  headline:
    fontFamily: "IBM Plex Sans Thai, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  title:
    fontFamily: "IBM Plex Sans Thai, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.01em"
  body:
    fontFamily: "IBM Plex Sans Thai, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  label:
    fontFamily: "IBM Plex Sans Thai, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0em"
  data-mono:
    fontFamily: "IBM Plex Mono, ui-monospace, SFMono-Regular, monospace"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.4
    fontFeature: "tnum"
rounded:
  sm: "8px"
  md: "10px"
  lg: "14px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.arctic-cyan}"
    textColor: "{colors.frost-surface}"
    rounded: "{rounded.md}"
    padding: "10px 14px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.arctic-cyan-hover}"
  button-secondary:
    backgroundColor: "{colors.frost-surface}"
    textColor: "{colors.slate-ink}"
    rounded: "{rounded.md}"
    padding: "10px 14px"
    height: "44px"
  surface-panel:
    backgroundColor: "{colors.frost-surface}"
    textColor: "{colors.slate-ink}"
    rounded: "{rounded.lg}"
    padding: "20px"
  surface-inset:
    backgroundColor: "{colors.frost-inset}"
    textColor: "{colors.slate-ink}"
    rounded: "{rounded.md}"
    padding: "14px"
---

# Design System: Smart Fridge Guard

## Overview

**Creative North Star: "The Cold-Chain Instrument"**

Smart Fridge Guard is an operational telemetry interface built for immediate, three-second cold-chain triage on mobile phones and packet-level verification during laptop demos. It pairs cool Arctic slate surfaces with crisp `1px` structural hairlines and tabular numeric alignment so live sensor updates read cleanly without visual vibration or decorative clutter.

Both light mode (default daytime kitchen/lab) and dark mode (low-light bench monitoring) obey the same restrained hierarchy. Color is strictly functional: neutral surfaces carry layout structure, Arctic Cyan marks interactive controls and the primary food-temperature series, and emerald/amber/crimson are reserved exclusively for operational health states (`OK`, `WARNING`, `ALERT`).

**Key Characteristics:**
- Cool Arctic slate neutrals (`#f3f6f8` light / `#0b1117` dark) with zero violet or lavender hues
- Tabular numeric precision (`tabular-nums`) across all temperatures, timers, `seq` counters, and latency readouts
- Dual-mode accessibility: every state pairs semantic color with an explicit Lucide icon and Thai/English label
- Mobile-first single column (`360px`) scaling cleanly into an asymmetric `5 / 7` 12-column operational workspace (`>= 1024px`)

## Colors

A restrained Arctic slate neutral foundation anchored by one operational cyan-teal accent and four strictly scoped semantic status roles.

### Primary
- **Arctic Cyan** (`#0e7490` light / `#22d3ee` dark): Primary action buttons (fan actuation), active range toggle, primary `t_food` chart series, and focus rings.
- **Arctic Cyan Hover** (`#0b5d74` light): Hover and pressed state for filled primary controls.
- **Arctic Cyan Tint** (`#e0f2f7` light / `#102e38` dark): Selected pill fills, icon wells, and brief incoming-packet flash highlights.

### Neutral
- **Frost Ground & Night Ground** (`#f3f6f8` light / `#0b1117` dark): Outer viewport canvas.
- **Frost Surface & Night Surface** (`#ffffff` light / `#121a22` dark): Primary card/panel surfaces (`1px` bordered).
- **Frost Inset & Night Inset** (`#eaf0f4` light / `#18232e` dark): Recessed data wells (node diagnostics, empty states, 3-hop topology nodes).
- **Hairline Borders** (`#d4dfe7` light / `#243240` dark): Crisp structural separation replacing heavy drop shadows.
- **Slate Ink & Secondary Ink** (`#0f172a` / `#475569` light; `#f1f5f9` / `#a8b8c8` dark): Primary and supporting labels maintaining WCAG AA+ contrast.

### Semantic Status
- **Operational OK** (`#047857` light / `#34d399` dark): Normal fridge operation (`OK`), closed door, online nodes.
- **Operational Warning** (`#b45309` light / `#fbbf24` dark): Open door, `t_food` between `6.0 °C` and `8.0 °C`, door-open chart shading, and `MOCK DATA` badge.
- **Operational Alert** (`#b91c1c` light / `#f87171` dark): Active alert code, `t_food > 8.0 °C`, node offline (`age > 30 s`), and `> 8 °C` chart danger band.
- **No Data** (`#475569` light / `#94a3b8` dark): Missing or stale shadow (`> 15 s`).

### Named Rules
**The Semantic Isolation Rule.** Emerald, amber, and crimson are strictly reserved for live operational state and threshold warnings—never used as brand decoration or static card accents.

**The Zero-Violet Rule.** No hue in the violet/lavender spectrum appears anywhere in surfaces, accents, charts, or status badges.

## Typography

**Display & Body Font:** `IBM Plex Sans Thai` (with `-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` fallback)
**Label/Mono Font:** `IBM Plex Mono` (with `ui-monospace, SFMono-Regular, Menlo, monospace` fallback)

**Character:** Workhorse bilingual technical sans pairing crisp Thai legibility with tabular numerals (`tabular-nums`) and `IBM Plex Mono` reserved strictly for telemetry identifiers (`seq`, `RSSI`, `latency`, timestamps, firmware version).

### Hierarchy
- **Primary Readout** (`700`, `1.875rem`–`2.25rem` / `30px`–`36px`, `tabular-nums`): Live `t_food` and `t_air` temperatures inside the Status Hero.
- **Headline** (`700`, `1.25rem`–`1.5rem` / `20px`–`24px`, `line-height: 1.25`): Overall status statement (`ตู้เย็นทำงานปกติ`, `ประตูเปิดอยู่`, etc.).
- **Title** (`600`, `1rem`–`1.125rem` / `16px`–`18px`, `line-height: 1.35`): Section headings (`กราฟอุณหภูมิย้อนหลัง`, `ไทม์ไลน์เหตุการณ์ล่าสุด`, `สุขภาพระบบ`).
- **Body** (`400`–`500`, `0.875rem` / `14px`, `line-height: 1.5`): Status explanations, timeline entries, and device summaries.
- **Label / Telemetry** (`500`–`600`, `0.75rem` / `12px`, `line-height: 1.4`): Field tags (`t_food`, `age_a_s`, `pdr_a`), axis ticks, and timestamps.

### Named Rules
**The Tabular Lock Rule.** Every live-updating number (`°C`, `s`, `seq`, `ms`, `%`, `dBm`, `HH:MM:SS`) uses `font-variant-numeric: tabular-nums` so digits never shift horizontally during live updates.

## Layout

Mobile-first single column (`360px`+) centered inside a `1360px` max-width container (`px-4` mobile, `px-6` `>= 640px`). At laptop width (`>= 1024px`, Tailwind `lg:`), the workspace uses a balanced 3-tier 12-column operational grid (`20px` gap):
- **Top operational tier (6 + 6 cols):** Left holds `StatusHero` + `StateTiles`; right stretches `TemperatureChart` to align flush with the left edge's bottom baseline.
- **Middle telemetry bar (12 cols):** Full-width 4-column `AiAndAmbientStrip` (`AI Recovery | Room Temp | Room Humidity | PIR Motion`).
- **Bottom diagnostics tier (5 + 7 cols):** Left holds `EventTimeline` (`h-full`, scrollable beyond 6 items); right holds `SystemHealth` (`h-full`).

## Elevation & Depth

Surfaces rely on tonal stepping (`--bg-page` → `--bg-surface` → `--bg-subtle`) and `1px` hairline borders rather than heavy drop shadows. Subtle elevation (`0 1px 2px rgba(15, 23, 42, 0.05)` light; `0 1px 3px rgba(0, 0, 0, 0.35)` dark) grounds primary panels cleanly without glowing halos.

### Named Rules
**The Two-Level Box Rule.** Panels hold at most one recessed inset layer (`surface-panel` → `surface-inset`); never nest cards three levels deep.

## Shapes

Consistent soft-technical corner radii: `14px` (`--r-lg`) for primary operational panels, `10px` (`--r-md`) for inset wells, buttons, and segmented controls, and `8px` (`--r-sm`) for compact status badges. Every border is `1px solid` (`border-hairline` or semantic status border).

## Components

### Buttons
- **Shape:** Gently rounded technical rectangles (`10px` radius), minimum `44px` height (`min-h-[44px]`) across all viewports for reliable touch interaction.
- **Primary:** Solid Arctic Cyan fill (`#0e7490` light / `#22d3ee` dark) with high-contrast label; used exclusively for the primary fan actuation button.
- **Secondary:** Neutral surface fill with `1px` border (`--border-strong`), stepping cleanly to `--bg-subtle` on hover (`Export CSV`, theme toggle, mock trigger buttons).

### Status Hero
- **Style:** Full-width semantic container (`14px` radius, `1px` semantic border) leading with an icon badge, status code pill (`OK` / `WARNING` / `ALERT` / `NO DATA`), Thai headline, and a recessed dual-column temperature strip (`t_food` | `t_air`) that flashes briefly (`550ms`) on incoming shadow packets.

### 3-Hop Cold-Chain Signal Strip (Signature Component)
- **Style:** Horizontal 3-node topology flow inside System Health (`ESP-NOW Nodes` → `Gateway ESP32` → `End-to-End Latency`), aligning live `seq_a`/`seq_b`, `rssi`/`buf`, and `last/mean latency` directly for side-by-side serial monitor verification.

## Do's and Don'ts

### Do:
- **Do** keep every interactive button, toggle, and segmented option at `min-height: 44px`.
- **Do** pair every color state with a crisp Lucide SVG icon and explicit Thai/English label.
- **Do** format every live sensor value, timer, and sequence counter with `tabular-nums`.
- **Do** mark simulated telemetry visibly with the `MOCK DATA` pill in the top utility bar.

### Don't:
- **Don't** add eyebrows/kickers above headings, gradient text, or violet/lavender tints.
- **Don't** replace Lucide SVG icons with emoji glyphs inside UI controls or status cards.
- **Don't** use colored borders thicker than `1px` on cards or alerts.
- **Don't** fabricate Phase 2 AI values when `pred_recovery_s === -1`.
