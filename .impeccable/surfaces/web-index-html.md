---
version: 1
slug: "web-index-html"
primary_target: "web/index.html"
related_targets: []
---

# Surface Brief — Smart Fridge Guard Dashboard

- **Scope & Mode:** `web/` (`web/index.html` + `web/src/App.tsx`), **Operate** mode.
- **Audience & Job:**
  - Fridge owner on mobile (360px+): 3-second check of fridge health (`OK` / `WARNING` / `ALERT` / `NO DATA`), food vs air temperatures, door/compressor/fan states.
  - Project team / examiner on laptop (1280px+): live verification of multi-node ESP-NOW telemetry (`Node A`, `Node B`, `Gateway` -> `NETPIE2020`), sequence synchronization with serial monitor, end-to-end latency, CSV export, and remote fan actuation with shadow confirmation.
- **Constraints:** `01_CONTRACT.md` §7 binding field names, `deriveStatus(shadow)` exact logic, Thai primary + English telemetry labels, `IBM Plex Sans Thai` + tabular numerals, light + dark system theme (with manual toggle), no violet/lavender, ≥44px touch targets, Lucide SVG icons (no emoji icons).

## Direction contract

- **THESIS:** Refuse generic SaaS glassmorphic IoT card grids and neon cyberpunk dark dashboards; build a calm, high-precision cold-chain instrument inspired by clinical refrigeration telemetry and transit wayfinding, where operational status dominates in 3 seconds and every packet hop from sensor node to browser is traceable.
- **OWN-WORLD:** Arctic slate-and-ice neutral surfaces (`#F4F7F9` / `#FFFFFF` in light; `#0B1117` / `#131C26` in dark) paired with a single cold-cyan/teal operational accent (`#0E7490` light / `#22D3EE` dark), crisp `1px` hairline structural rules (`rw-centre-rail` discipline), strict tabular numeric alignment (`ikeda-datamatics` data precision), and semantic status tokens (emerald `#059669`, amber `#D97706`, crimson `#DC2626`) reserved strictly for live state.
- **STORY:** Within 3 seconds, the user knows whether food is safe (`t_food`, `t_air` inside the Status Hero), what Door/Compressor/Fan are doing right now, how temperatures trended against the 8 °C danger band with shaded door-open intervals, and whether Node A, Node B, and the Gateway are healthy and low-latency.
- **FIRST VIEWPORT:**
  - Compact top utility bar (`Smart Fridge Guard`, live connection dot + timestamp, `MOCK DATA` pill when simulated, theme toggle, mode switch).
  - Desktop (1280px+): Asymmetric 2-column operational workspace (`~42%` left live state & control rail, `~58%` right trend & diagnostics column). Left leads with the full-width Status Hero (`OK / WARNING / ALERT / NO DATA` + `t_food` & `t_air` large tabular readings), followed by the 3-tile state row (Door, Compressor, Fan with inline duration selector `30s / 2m / 5m` and shadow-confirmed state), AI Prediction status strip (`pred_recovery_s`), and ambient Room + PIR strip. Right holds the interactive Temperature Chart (`1h | 6h | 24h`, 8 °C danger band, door-open shading), Event Timeline (last 20), and collapsible System Health panel (open by default on desktop/demo) featuring the signature **3-Hop Cold-Chain Signal Strip** (`Node A` / `Node B` -> `Gateway` -> `NETPIE`) with live `seq`, `age`, `pdr`, `tx_fail`, `latency` (`last / mean / min / max`), and CSV export.
  - Mobile (360px): Single column ordered strictly by urgency: Header -> Status Hero -> 3 State Tiles -> AI Prediction -> Temperature Chart -> Room/PIR -> Event Timeline -> System Health.
- **FORM:** Code-led Operate surface (grounded cold-chain telemetry layout, raised by `wayfinding-cartography` 3-hop topology signal strip, `ikeda-datamatics` tabular density, and `rw-centre-rail` 1px hairline framing), `seed:77d3315854c5eb2b`.
- **FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
