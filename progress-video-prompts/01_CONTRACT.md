# 01_CONTRACT.md — Smart Fridge Guard: shared system contract

> **Attach this file to EVERY prompt (02–05, 07).** It is the single source of truth.
> If a prompt and this contract disagree, this contract wins.

## 1. Project summary

"Smart Fridge Guard" (ตู้เย็นเฝ้าระวังด้วย AI) is a university embedded-systems project (team PrintInwza067).
Two ESP32 sensor nodes send fridge data over **ESP-NOW** to an ESP32 **gateway**. The gateway reads
its own sensors, runs (later) an on-device regression model, controls a fan on Node A, publishes to
**NETPIE2020** over **MQTT/TLS**, and sends alerts to **Discord** via webhook.

**Current milestone: progress video (≤ 2 min)** showing data flowing end to end:
`sensor node → gateway → cloud (NETPIE2020) → dashboard`.
Phase 1 (now) = everything needed for that video, done properly. Phase 2 (later) = AI model, full OTA demo,
tuning. Leave clearly marked `// TODO(phase2):` hooks, never fake features silently.

```
Node A (in/on fridge) ──ESP-NOW + app ACK──┐
  DS18B20×2, LDR, 5V fan (actuator) <──fan cmd──┤
                                             Gateway ESP32 ──MQTT over TLS──> NETPIE2020 ──> Freeboard dashboard
Node B (beside fridge) ──ESP-NOW + app ACK──┘   DHT22, PIR      └──HTTPS webhook──> Discord
  MPU6050 (compressor vibration), reed switch (ISR)
```

## 2. Toolchain (all firmware)

- **Arduino IDE 2.x + "esp32 by Espressif Systems" core 3.x** (ESP-IDF 5 based).
  - Core 3.x ESP-NOW receive callback signature is
    `void onRecv(const esp_now_recv_info_t *info, const uint8_t *data, int len)` (MAC = `info->src_addr`).
  - Send callback: `void onSent(const uint8_t *mac, esp_now_send_status_t status)` — check the installed core
    version; if 3.3+ changed it to `const wifi_tx_info_t*`, support it with a `#if ESP_ARDUINO_VERSION` guard.
- Libraries (Library Manager names): `OneWire`, `DallasTemperature`, `Adafruit MPU6050` (+ Adafruit Unified Sensor),
  `DHT sensor library` (Adafruit), `PubSubClient` (Nick O'Leary), `ArduinoJson` **v7**.
- Each sketch folder contains its **own byte-identical copy** of `espnow_protocol.h` (Arduino IDE cannot
  include from outside the sketch folder). The header text in §4 is canonical.

## 3. Repo layout

```
smart-fridge-guard/
├─ .gitignore                    # must contain: **/secrets.h
├─ firmware/
│  ├─ node_a/   node_a.ino, espnow_protocol.h, config.h
│  ├─ node_b/   node_b.ino, espnow_protocol.h, config.h
│  └─ gateway/  gateway.ino, espnow_protocol.h, config.h, secrets.example.h, (secrets.h — git-ignored)
├─ cloud/       netpie_shadow_schema.json, dashboard_setup.md
├─ tools/       mqtt_monitor.py
└─ docs/
```

## 4. ESP-NOW protocol (`espnow_protocol.h`, canonical)

```c
#pragma once
#include <stdint.h>

#define PROTO_VER 1

enum MsgType : uint8_t {
  MSG_NODE_A_DATA = 1,   // A -> GW, periodic + on light change
  MSG_NODE_B_DATA = 2,   // B -> GW, periodic
  MSG_DOOR_EVENT  = 3,   // B -> GW, immediately on debounced reed change
  MSG_FAN_CMD     = 4,   // GW -> A
  MSG_ACK         = 5    // receiver -> sender (application-level ACK)
};

enum NodeId : uint8_t { NODE_GW = 0, NODE_A = 1, NODE_B = 2 };

typedef struct __attribute__((packed)) {
  uint8_t  ver;      // PROTO_VER
  uint8_t  type;     // MsgType
  uint8_t  node;     // NodeId of SENDER
  uint8_t  flags;    // bit0 = is_retry
  uint16_t seq;      // per-sender, increments per NEW message (not per retry)
  uint32_t ms;       // sender millis() when message was created
} MsgHeader;         // 10 bytes

typedef struct __attribute__((packed)) {
  MsgHeader h;
  float    t_air_c;     // DS18B20 in air; NAN if sensor missing (-127 -> NAN)
  float    t_food_c;    // DS18B20 in water glass (food proxy); NAN if missing
  uint16_t ldr_raw;     // 0..4095 (ADC1 pin)
  uint8_t  light_on;    // 1 = fridge lamp on => door open (hysteresis applied)
  uint8_t  fan_on;      // actual fan output state
} NodeAData;

typedef struct __attribute__((packed)) {
  MsgHeader h;
  float    vib_rms_g;   // RMS of accel magnitude minus its mean over the window, in g
  uint8_t  comp_on;     // 1 = compressor running (threshold + hysteresis + N windows)
  uint8_t  door_open;   // current debounced reed state
  uint32_t door_open_ms;// how long the door has been open now (0 if closed)
  uint16_t door_events; // counter of debounced changes since boot
} NodeBData;

typedef struct __attribute__((packed)) {
  MsgHeader h;
  uint8_t  door_open;   // new state
  uint32_t edge_ms;     // millis() at the ISR edge
  uint32_t last_open_duration_ms; // filled when door CLOSES, else 0
} DoorEvent;

typedef struct __attribute__((packed)) {
  MsgHeader h;
  uint8_t  fan_on;      // 0/1
  uint16_t duration_s;  // auto-off failsafe; 0 = until next command
  uint8_t  reason;      // 0 manual, 1 rule, 2 ai (phase2), 3 random-training
} FanCmd;

typedef struct __attribute__((packed)) {
  MsgHeader h;
  uint8_t  acked_type;
  uint16_t acked_seq;
} AckMsg;
```

### Reliability rules (E4)
- Every non-ACK message is answered by the receiver with `MSG_ACK` (`acked_type`, `acked_seq`).
- Sender waits **150 ms** for the ACK; retries up to **3** times with backoff 150/300/600 ms, setting `flags bit0`.
  Same `seq` on retries. After final failure: log it, increment `tx_fail` counter, keep going (never block sensing).
- Receiver **de-duplicates** by `(node, type, seq)`: still ACK a duplicate, but don't process it twice.
- ESP-NOW MAC-layer status (`onSent`) is logged too, but the **app-level ACK** is what counts.
- Validate `ver`, `type`, and `len == sizeof(struct)` on receive; drop anything else with a log line.

### Wi-Fi channel rule (very common failure!)
The gateway is connected to the router in STA mode, so its radio is fixed on the **router's channel**.
Nodes do not join Wi-Fi; at boot they must **scan for `WIFI_SSID` to find its channel** and call
`esp_wifi_set_channel(ch, WIFI_SECOND_CHAN_NONE)` before adding the peer. Fallback: if no ACK for
10 s, rescan. Gateway calls `WiFi.setSleep(false)` so it doesn't miss ESP-NOW frames.

### Addressing
- Nodes have `GATEWAY_MAC` in `config.h`. Gateway prints its STA MAC at boot (`WiFi.macAddress()`).
- Gateway learns node MACs from received packets (add peer on first packet), so it can send ACK/FAN_CMD.

## 5. Timing

| What | Interval |
|---|---|
| Node A periodic send | 2 s, plus immediately on `light_on` change |
| Node B periodic send | 1 s (one vibration window) |
| Node B door event | immediately after 50 ms debounce |
| Gateway sensors (DHT22, PIR) | DHT22 every 2.5 s (sensor limit), PIR level read every 200 ms |
| Gateway → NETPIE shadow | every `PUBLISH_INTERVAL_MS` (default 3000) + immediately on door event / alert |

## 6. Default pin map (change in `config.h` if wiring differs)

ESP-NOW uses the radio ⇒ **ADC2 pins do not work. Analog inputs must be on ADC1 (GPIO32–39).**

| Board | Part | Pin | Notes |
|---|---|---|---|
| Node A | DS18B20 ×2 (one bus) | GPIO27 | 4.7 kΩ pull-up to 3.3 V. Identify which address is air vs food at boot. |
| Node A | LDR module AO | GPIO34 | ADC1, input-only pin |
| Node A | Fan via NPN (S8050/2N2222) | GPIO25 → 1 kΩ → base | Fan + to 5 V, fan − to collector, emitter GND, 1N4007 across fan (cathode to +5 V) |
| Node B | MPU6050 SDA/SCL | GPIO21 / GPIO22 | I²C addr 0x68 |
| Node B | Reed switch (NO) | GPIO27 | `INPUT_PULLUP`, other leg to GND. Magnet near ⇒ LOW ⇒ door **closed** |
| Gateway | DHT22 | GPIO4 | 10 kΩ pull-up |
| Gateway | PIR HC-SR501 OUT | GPIO27 | 3.3 V logic out |
| All | Status LED | GPIO2 | on-board LED |

## 7. Cloud contract — NETPIE2020

- Broker: `mqtt.netpie.io`, **TLS port 8883** (verify on docs.netpie.io). Client ID = Device *Client ID*,
  username = *Token*, password = *Secret*. All three live in `secrets.h` only.
- Gateway publishes **shadow** to topic `@shadow/data/update` with payload `{"data": { ... }}`:

```json
{"data":{
  "t_air":4.8, "t_food":5.1, "light":0, "door":0, "door_open_s":0,
  "vib":0.012, "comp":1, "fan":0,
  "room_t":29.5, "room_h":61.0, "pir":0,
  "pred_recovery_s":-1, "anomaly":0, "alert":"",
  "seq_a":123, "seq_b":456, "age_a_s":1, "age_b_s":0,
  "tx_fail_a":0, "tx_fail_b":0, "pdr_a":99.6, "pdr_b":100.0, "buf":0, "rssi":-55,
  "uptime_s":3600, "fw":"gw-0.1.0", "ts":1763280000000
}}
```

  - `pred_recovery_s = -1` means "model not deployed yet" (phase 2). Never invent a number.
  - `age_a_s` / `age_b_s` = seconds since last packet from that node (proves liveness on the dashboard).
  - `ts` = epoch ms from NTP (`configTime(7*3600, 0, "pool.ntp.org", "time.google.com")`), 0 if not synced.
  - Numbers rounded to 2 decimals; NAN sensor values → JSON `null`.
- Events (door open/close, alerts) also go to `@msg/fridge/event`:
  `{"ev":"door_open","node":"B","seq":457,"ts":...}`, `{"ev":"alert","code":"DOOR_LEFT_OPEN","msg":"...","ts":...}`.
- Gateway subscribes to `@msg/fridge/cmd` for manual control: `{"fan":1,"duration_s":30}`.
- NETPIE Device **Shadow Schema** must declare every field above with types and **feed enabled** for the numeric
  ones so the dashboard can chart history.

## 8. Alert rules (Phase 1, rule-based; AI anomaly is phase 2)

| Code | Condition | Action |
|---|---|---|
| `DOOR_LEFT_OPEN` | door open > `DOOR_OPEN_ALERT_S` (default 60; use 15 for the demo) | Discord + `@msg/fridge/event` |
| `COMPRESSOR_STOPPED` | `comp == 0` for > `COMP_OFF_ALERT_MIN` (default 45) while door closed | Discord + event |
| `TEMP_HIGH` | `t_food > TEMP_HIGH_C` (default 8.0) for > 5 min | Discord + event |
| `NODE_OFFLINE` | no packet from a node for > 30 s | Discord + event |

Each alert fires once, then is re-armed only after the condition clears (no spam). Discord rate limit: ≥ 5 s between posts.

## 9. Security (E5)
- `secrets.h` holds `WIFI_SSID, WIFI_PASS, NETPIE_CLIENT_ID, NETPIE_TOKEN, NETPIE_SECRET, DISCORD_WEBHOOK_URL, OTA_PASSWORD`.
  Only `secrets.example.h` (placeholders) is committed; `.gitignore` has `**/secrets.h`.
- MQTT uses `WiFiClientSecure` + **root CA PEM** for mqtt.netpie.io. A `#define ALLOW_INSECURE_TLS 0` switch may exist for
  first bring-up only and must print a loud warning when enabled.
- Nodes need only `WIFI_SSID` (for channel scan) and `GATEWAY_MAC` — no passwords on nodes.

## 10. Serial log format (all boards, 115200 baud) — the video depends on this

One line per event, greppable, with millis and seq so the same packet can be followed across screens:
```
[A  12034] TX NODE_A_DATA seq=123 t_air=4.81 t_food=5.10 ldr=310 light=0 fan=0
[A  12051] ACK seq=123 (17 ms)
[GW 12040] RX A seq=123 t_air=4.81 ... rssi=-48 -> ACK
[GW 13000] PUB shadow ok seq_a=123 seq_b=456 bytes=412
[B  20110] ISR door edge -> DOOR OPEN (debounced)
[GW 20125] EVENT door_open -> PUB @msg/fridge/event ok
```

## 11. Grading alignment (from the course spec — keep these visible in code and dashboard)
- **Scalability (II, 3 pts = 2 physical nodes at once):** every message carries `node`; gateway keeps a per-node
  state table indexed by `NodeId` (array sized `MAX_NODES`), not hard-coded `if A … else B` spaghetti.
  Dashboard shows A and B separately with their own liveness (`age_a_s`, `age_b_s`).
- **Metrics (IV, needs ≥3 real metrics):** firmware must already expose data for:
  - *Packet delivery rate* node→gateway: gateway counts unique packets per node and computes
    `pdr_a`, `pdr_b` = unique_received / (last_seq − first_seq + 1) × 100 (add both to the shadow).
  - *End-to-end latency* sensor→dashboard: `ts` in the shadow + `tools/mqtt_monitor.py` measures receive time − `ts`.
    Sensor→actuator: gateway logs `LAT door_edge->fan_cmd=<ms>` when a rule sends a fan command.
  - *Uptime*: `uptime_s` in the shadow; node uptime from `h.ms`.
- **Robustness (III):** auto-reconnect Wi-Fi and MQTT with backoff; nodes rescan channel if ACKs stop; watchdog
  (`esp_task_wdt`) on the gateway; everything recovers by itself after power or Wi-Fi loss.
- **Demo Wi-Fi:** university Wi-Fi often blocks ESP32 — design for a **phone hotspot** (2.4 GHz, WPA2).

## 12. Coding rules for the AI producing code
- Output **complete, compilable files** — no "..." and no "rest unchanged". Secrets are the only placeholders.
- Non-blocking: no `delay()` in loops that must stay responsive (use `millis()` or FreeRTOS `vTaskDelay`).
- No `String` concatenation in hot paths; use `snprintf` into fixed buffers.
- Every tunable is a `#define` in `config.h` with a comment.
- After the code: a short **wiring checklist**, **upload steps**, **what correct serial output looks like**,
  and **assumptions made**. Explanations in **Thai**, code and comments in **English**.
- Do not ask clarifying questions; make reasonable assumptions and list them.
