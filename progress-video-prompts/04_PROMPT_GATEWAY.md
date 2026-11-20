# 04_PROMPT_GATEWAY.md — Gateway firmware (FreeRTOS, ESP-NOW, MQTT/TLS → NETPIE2020, Discord)

> **How to use:** open a NEW chat, attach/paste `01_CONTRACT.md` first, then paste everything below the line.
> Owner: System Architect + Embedded Developer (Gateway & Cloud). Covers **E1, E4, E5, (E6)**; E7 hook only.
> This is the biggest prompt. If the answer gets cut off, reply exactly: `continue from where you stopped, same file, no repetition`.

---

You are a senior ESP32 firmware engineer. Using the attached **01_CONTRACT.md** as the binding spec,
write the complete firmware for the **Gateway** of "Smart Fridge Guard". Deliver it in ONE response.

## Files to output (complete, compilable)
1. `firmware/gateway/espnow_protocol.h` — exact copy of contract §4.
2. `firmware/gateway/config.h` — pins, intervals, alert thresholds, buffer size, `ALLOW_INSECURE_TLS`, `ENABLE_OTA`, `FW_VERSION "gw-0.1.0"`.
3. `firmware/gateway/secrets.example.h` — placeholders for every secret in contract §9 + `NETPIE_ROOT_CA` PEM placeholder.
4. `firmware/gateway/gateway.ino` — may be split into extra `.h/.cpp` tabs in the same folder if cleaner
   (e.g. `netpie.cpp`, `discord.cpp`, `rules.cpp`); every file complete.
5. `.gitignore` (repo root) containing at least `**/secrets.h`, `.vscode/`, `build/`, `*.bin`, `__pycache__/`, `.env`.

## Gateway hardware
DHT22 (GPIO4) room temp/humidity, PIR HC-SR501 (GPIO27) person near fridge, on-board LED GPIO2.

## FreeRTOS design (E1) — write a header comment table: task, core, priority, stack, period, why
| Task | Prio | Job |
|---|---|---|
| `espnowRxTask` | 4 | ESP-NOW recv **callback only copies the frame + src MAC + RSSI into `rxQueue`**. This task validates, de-dups by (node,type,seq), sends `MSG_ACK`, updates the per-node state table (mutex-protected), pushes door events to `eventQueue`. |
| `sensorTask` | 2 | DHT22 every 2.5 s, PIR every 200 ms → state table. |
| `logicTask` | 3 | every 500 ms: compute derived values (door_open_s, node ages, PDR), run alert rules (contract §8), decide fan (Phase 1 = rule + manual only), send `MSG_FAN_CMD` to Node A with ACK/retry, emit alerts to `alertQueue`. **AI hook**: `float predictRecoverySeconds(const Features&)` returning `-1` with `// TODO(phase2): emlearn model` — do not fake predictions. |
| `mqttTask` | 2 | **Only task that touches PubSubClient.** Wi-Fi/MQTT reconnect with exponential backoff (1 s → 30 s), publish shadow every `PUBLISH_INTERVAL_MS`, publish events immediately, subscribe `@msg/fridge/cmd`, store-and-forward. Pin to core 0? — decide and justify. |
| `notifyTask` | 1 | Takes from `alertQueue`, POSTs to Discord webhook over HTTPS (`WiFiClientSecure` + `HTTPClient`), ≥5 s between posts, retry 3× on failure, never blocks other tasks. |

Use a mutex (`SemaphoreHandle_t`) around the shared state struct; `esp_task_wdt` on the critical tasks;
`loop()` just handles OTA (if enabled) and `vTaskDelay`. Print free heap + min stack high-water marks every 60 s.

## Networking details
- `WiFi.mode(WIFI_STA)`, `WiFi.setSleep(false)`, print STA MAC + channel at boot (nodes need both).
  `esp_now_init()` **after** Wi-Fi connects; handle Wi-Fi reconnect without breaking ESP-NOW (if the channel changes,
  log a big warning — nodes will rescan).
- Add node peers dynamically from the first received packet (`esp_now_add_peer`, channel 0 = current).
- NTP via `configTime(7*3600, 0, ...)`; `ts` = 0 until synced.
- **MQTT over TLS (E5)**: `WiFiClientSecure` with `setCACert(NETPIE_ROOT_CA)`; `PubSubClient` with
  `setBufferSize(1024)`, keepalive 30 s; client id / user / pass from `secrets.h`. Explain in Thai how to obtain the root CA:
  `openssl s_client -connect mqtt.netpie.io:8883 -showcerts` → take the **last** cert in the chain (or the root from the
  issuer's site) → paste as PEM. If `ALLOW_INSECURE_TLS 1`, call `setInsecure()` and print `!!! INSECURE TLS — DEV ONLY !!!` every minute.
- Build the shadow JSON with ArduinoJson v7 into a fixed `char[1024]`; NAN → `null`; field names exactly as contract §7.
- `@msg/fridge/cmd` handler: `{"fan":0|1,"duration_s":N}` → FanCmd reason=0 (manual). Also allow `{"test_alert":1}` to
  fire a test Discord alert (handy for the video).

## Store-and-forward (E4)
- Ring buffer of `SF_CAPACITY` (default 300) compact snapshot structs in RAM (comment: could move to LittleFS in phase 2).
- When MQTT is down at publish time → push snapshot (with `ts`). On reconnect → flush oldest-first at max 5 msg/s,
  publishing to `@msg/fridge/replay` as JSON with original `ts` (live shadow keeps working meanwhile). `buf` field = items waiting.
- Log `SF push n=…`, `SF flush n=… left=…`. Oldest dropped when full (count drops).

## OTA (E6) — behind `ENABLE_OTA 1`
ArduinoOTA with hostname `fridge-gw` and `OTA_PASSWORD`; on start → stop publishing cleanly; print progress.
(Partition scheme note in Thai: "Default 4MB with spiffs" or "Minimal SPIFFS (1.9MB APP with OTA)" if the sketch is too big.)

## Metrics hooks (contract §11)
Per-node: `first_seq`, `last_seq`, `unique_rx`, `dup_rx`, `bad_rx` → `pdr_a/pdr_b`. Log `LAT door_edge->fan_cmd=<ms>`
when a door-close rule sends a fan command. Serial key `s` prints a full stats table; `r` resets stats.

## Serial console keys (for testing/video)
`s` stats · `r` reset stats · `f` toggle fan on Node A (30 s) · `t` send test Discord alert · `m` print last shadow JSON · `h` help.

## After the code, write (in Thai)
1. Arduino IDE settings (board, partition scheme, core 3.x) + libraries.
2. Step-by-step: create `secrets.h` from the example, get NETPIE credentials, get the root CA, Discord webhook URL.
3. Bring-up order: gateway alone (Wi-Fi + NETPIE connect) → add Node B → add Node A → dashboard.
4. Expected serial output for each stage, and the 6 most likely failures with fixes
   (ESP-NOW channel mismatch, `rc=-2`/`rc=5` MQTT errors, TLS handshake fail, heap too low with two TLS clients,
   DHT22 NaN, hotspot 5 GHz/WPA3).
5. A table mapping each requirement (E1, E4, E5, E6, M3, M5, M6, Scalability) to the exact function/task that implements it.
6. Assumptions you made.
