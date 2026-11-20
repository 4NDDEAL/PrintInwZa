> **อัปเดต: โปรเจกต์ย้ายมาใช้ Blynk แล้ว** คู่มือตั้งค่าปัจจุบันอยู่ใน `cloud/blynk_setup.md` เนื้อหา NETPIE ด้านล่างเป็นเอกสารเดิม ไม่ใช้กับเฟิร์มแวร์ปัจจุบัน

# คู่มือติดตั้งและทดสอบ Gateway (Smart Fridge Guard)

ไฟล์เฟิร์มแวร์: [gateway.ino](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/gateway/gateway.ino) · [config.h](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/gateway/config.h) · [secrets.example.h](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/gateway/secrets.example.h) · [gateway_types.h](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/gateway/gateway_types.h) · [rules.cpp](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/gateway/rules.cpp) · [netpie.cpp](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/gateway/netpie.cpp) · [discord.cpp](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/gateway/discord.cpp) · [espnow_protocol.h](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/gateway/espnow_protocol.h)

---

## 1. การตั้งค่า Arduino IDE และ Libraries

- **Board:** `ESP32 Dev Module` (**esp32 by Espressif Systems** Core **3.x** — ทดสอบคอมไพล์ผ่านบน `3.3.9` โดยไม่มี warning)
- **Partition Scheme:** `Default 4MB with spiffs (1.2MB APP/1.5MB SPIFFS)` ใช้ได้ทันที (ขนาดโปรแกรมที่วัดได้คือ **1,111,685 bytes / 84%**) — หาก Phase 2 เพิ่มโมเดล AI แล้วขนาดโตขึ้น ให้เปลี่ยนเป็น `Minimal SPIFFS (1.9MB APP with OTA/190KB SPIFFS)`
- **Libraries ที่ต้องติดตั้ง (Library Manager):**
  - `DHT sensor library` (Adafruit) + `Adafruit Unified Sensor`
  - `PubSubClient` (Nick O'Leary)
  - `ArduinoJson` **v7**

### Wiring Checklist (Gateway)
| อุปกรณ์ | ขา | ต่อเข้า ESP32 | หมายเหตุ |
|---|---|---|---|
| **DHT22** | VCC / GND / DATA | `3.3V` / `GND` / `GPIO4` | ใส่ตัวต้านทาน Pull-up `10 kΩ` ระหว่าง `GPIO4` กับ `3.3V` |
| **PIR HC-SR501** | VCC / GND / OUT | `5V` (VIN) / `GND` / `GPIO27` | ขา OUT ของ HC-SR501 เป็นลอจิก `3.3V` ต่อตรงเข้า ESP32 ได้ |
| **Status LED** | On-board | `GPIO2` | ติดสว่างเมื่อประตูเปิด |

---

## 2. ขั้นตอนสร้าง `secrets.h` + NETPIE + Root CA + Discord

1. คัดลอก [secrets.example.h](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/gateway/secrets.example.h) เป็น `firmware/gateway/secrets.h` (ห้าม commit ลง Git — `.gitignore` บังคับ ignore `**/secrets.h` แล้ว)
2. ใส่ค่า `WIFI_SSID` และ `WIFI_PASS` ของ **Hotspot มือถือ 2.4 GHz (WPA2)**
3. สร้าง Project `smart-fridge-guard` → Device `fridge-gw` บน `portal.netpie.io` (ดูรายละเอียดใน [netpie_setup.md](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/cloud/netpie_setup.md)) แล้วก๊อป **Client ID / Token / Secret** ใส่ใน `secrets.h`
4. **ดึง Root CA ของ `mqtt.netpie.io:8883`:**
   ```bash
   openssl s_client -connect mqtt.netpie.io:8883 -showcerts
   ```
   คัดลอก Certificate **ตัวสุดท้ายใน chain** (`-----BEGIN CERTIFICATE-----` ถึง `-----END CERTIFICATE-----`) มาวางแทน `NETPIE_ROOT_CA` ใน `secrets.h`
   *(หากต้องการทดสอบต่อครั้งแรกก่อนหา Root CA ให้ตั้ง `#define ALLOW_INSECURE_TLS 1` ใน `config.h` ชั่วคราว แล้วตั้งกลับเป็น `0` เมื่อได้ Root CA แล้ว)*
5. สร้าง Discord Webhook ในช่อง `#fridge-alerts` (ดู [discord_setup.md](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/cloud/discord_setup.md)) แล้ววาง URL ใน `DISCORD_WEBHOOK_URL`
6. ตั้ง `OTA_PASSWORD` ใน `secrets.h` สำหรับอัปโหลดแบบไร้สาย (`fridge-gw.local`)

---

## 3. ลำดับ Bring-Up ระบบทีละขั้น

1. **Gateway เดี่ยว:** เปิด Hotspot 2.4 GHz → แฟลช Gateway → เปิด Serial Monitor `115200` → จด `Gateway STA MAC` และดูว่าต่อ Wi-Fi + `MQTT/TLS connected!` + `PUB shadow ok` สำเร็จ
   - กด `t` เพื่อทดสอบส่ง Discord Webhook (`Discord webhook ok (HTTP 204)`)
   - กด `m` เพื่อตรวจรูปแบบ Shadow JSON
2. **เพิ่ม Node B:** ใส่ `GATEWAY_MAC` + `WIFI_SSID` ใน `firmware/node_b/config.h` → แฟลช → เปิดประตูดู `RX B DOOR_EVENT door_open` และ `PUB shadow ok`
3. **เพิ่ม Node A:** ใส่ `GATEWAY_MAC` + `WIFI_SSID` ใน `firmware/node_a/config.h` → แฟลช → กด `f` บน Gateway หรือส่งคำสั่งจาก Cloud เพื่อทดสอบพัดลม
4. **Dashboard & Monitor:** เปิด NETPIE Portal Shadow / Freeboard และรัน `python tools/mqtt_monitor.py --stats`

---

## 4. Serial Output ที่คาดหวัง & 6 ปัญหาที่พบบ่อยพร้อมวิธีแก้

### ตัวอย่าง Serial Output ปกติ
```text
[GW 1240] Gateway STA MAC: 24:6F:28:AB:CD:EF (copy into node_a & node_b config.h!)
[GW 3120] Wi-Fi connected! IP=192.168.43.10 channel=6 RSSI=-42
[GW 3150] Task Watchdog armed (15 s)
[GW 4100] MQTT/TLS connected!
[GW 7105] Peer added node=2 mac=AA:BB:CC:11:22:33 (ok)
[GW 7106] RX B seq=1 vib=0.0120 comp=1 door=0 rssi=-48 -> ACK
[GW 9120] Peer added node=1 mac=AA:BB:CC:44:55:66 (ok)
[GW 9121] RX A seq=1 t_air=4.81 t_food=5.10 light=0 fan=0 rssi=-51 -> ACK
[GW 10100] PUB shadow ok seq_a=1 seq_b=1 bytes=412
```

### 6 ปัญหาที่พบบ่อยที่สุดและวิธีแก้
1. **ESP-NOW Channel ไม่ตรง (Node ส่งแล้ว `FAIL (no ACK)` ตลอด):**
   - *สาเหตุ:* Gateway อยู่บน channel ของ Hotspot แต่ Node สแกนไม่เจอ `WIFI_SSID` หรือกรอก `WIFI_SSID` ผิดตัวพิมพ์เล็ก-ใหญ่
   - *แก้:* เช็ก `WIFI_SSID` ใน `node_a/config.h` และ `node_b/config.h` ให้ตรงกับ Gateway และเช็ก `GATEWAY_MAC` ว่าใส่เป็น STA MAC (ไม่ใช่ AP MAC)
2. **MQTT เชื่อมต่อล้มเหลว `rc=-2` หรือ `rc=5`:**
   - *`rc=-2` (Network/TLS failed):* Wi-Fi ออกเน็ตไม่ได้, Root CA ผิด, หรือเวลาเครื่องยังไม่ซิงค์ — ลองตั้ง `ALLOW_INSECURE_TLS 1` ชั่วคราวเพื่อแยกปัญหา TLS vs Network
   - *`rc=5` (Not Authorized):* `NETPIE_CLIENT_ID` / `NETPIE_TOKEN` / `NETPIE_SECRET` ผิด หรือมี Client อื่น (เช่น `mqtt_monitor.py`) ใช้ Client ID เดียวกันเตะ Gateway ออก!
3. **TLS Handshake Fail (เกิดเฉพาะบาง Hotspot/เครือข่าย):**
   - *สาเหตุ:* Root CA ใน chain ไม่ใช่ Root CA ตัวบนสุด หรือ Hotspot บล็อกพอร์ต `8883`
   - *แก้:* ใช้ `openssl s_client` ดึงใบรับรองตัวสุดท้ายใน chain, ทดสอบ Hotspot เครือข่ายอื่น, และรอ NTP sync
4. **Heap เหลือน้อยเมื่อเปิด TLS พร้อมกัน (MQTT + Discord HTTPS):**
   - *สาเหตุ:* `WiFiClientSecure` กิน RAM ~40 KB ต่อการเชื่อมต่อ
   - *แก้:* โค้ดใน `discord.cpp` จัดสรร `WiFiClientSecure` เฉพาะตอนส่ง Discord แล้ว `delete` ทันทีที่เสร็จ พร้อมพิมพ์ `HEALTH free_heap=... min_heap=...` ทุก 60 วินาทีให้เฝ้าดู
5. **DHT22 อ่านได้ `NaN`:**
   - *สาเหตุ:* ลืม Pull-up `10 kΩ` ระหว่าง DATA กับ `3.3V` หรืออ่านถี่กว่า 2 วินาที
   - *แก้:* ตรวจสาย Pull-up และใช้ `DHT_INTERVAL_MS = 2500` (ตั้งไว้แล้วใน `config.h`)
6. **Hotspot มือถือต่อไม่ได้ (5 GHz หรือ WPA3):**
   - *สาเหตุ:* ESP32 รุ่นคลาสสิกใช้ได้เฉพาะ **2.4 GHz** และบาง Hotspot เปิด WPA3-only
   - *แก้:* ตั้ง Hotspot มือถือเป็น **2.4 GHz (Maximize Compatibility บน iPhone)** และใช้ **WPA2**

---

## 5. ตารางเชื่อมโยงเกณฑ์รายวิชา (Requirement-to-Code Traceability)

| หัวข้อเกณฑ์ | ไฟล์ / ฟังก์ชัน / Task ที่รับผิดชอบ |
|---|---|
| **E1 (FreeRTOS + Mutex + WDT)** | `gateway.ino`: `espnowRxTask` (Prio 4), `logicTask` (Prio 3), `sensorTask` (Prio 2), `mqttTask` (Core 1, Prio 2), `notifyTask` (Prio 1), `stateMutex`, `initWatchdog()` (`esp_task_wdt`) |
| **E4 (Reliability, ACK/Retry, Store & Forward)** | `gateway.ino` (`sendAck`, `sendFanCmdToNodeA`, de-dup `lastSeqByType`), `netpie.cpp` (`sfRing`, `sfPush`, `sfPop` → `@msg/fridge/replay`) |
| **E5 (Security — TLS & Secrets)** | `netpie.cpp` (`WiFiClientSecure` + `setCACert(NETPIE_ROOT_CA)`), `secrets_loader.h`, `.gitignore` (`**/secrets.h`) |
| **E6 (OTA)** | `gateway.ino`: `initOta()` (`ArduinoOTA`, hostname `fridge-gw`, หยุด publish MQTT อัตโนมัติระหว่างอัปเดต) |
| **M3 (Rules & Alerts)** | `rules.cpp`: `evaluateRulesAndFan()` (`DOOR_LEFT_OPEN`, `COMPRESSOR_STOPPED`, `TEMP_HIGH`, `NODE_OFFLINE`), `discord.cpp`: `notifyTask()` |
| **M5 (Cloud Storage / Feed)** | `netpie.cpp`: `buildShadowPayload()` → `@shadow/data/update` + `cloud/netpie_shadow_schema.json` (`feed: true`) |
| **M6 (Actuator Control)** | `netpie.cpp`: `onMqttMessage()` (`@msg/fridge/cmd`), `gateway.ino`: `sendFanCmdToNodeA()` (`MSG_FAN_CMD` + ACK/retry) |
| **Scalability (II — 2+ Nodes)** | `gateway_types.h`: `NodeStats nodes[MAX_NODES]` แยก state, seq, age, PDR ต่อ `NodeId` ไม่ hard-code |
| **Metrics (IV — PDR, Latency, Uptime)** | `rules.cpp`: `computeNodePdr()`, `gateway.ino`: `LAT door_edge->fan_cmd=...`, `netpie.cpp`: `ts`, `uptime_s`, `pdr_a`, `pdr_b` |

---

## 6. Assumptions

- ใช้ Hotspot 2.4 GHz (WPA2) เพื่อให้ Gateway และ Node ทั้งสองอยู่บน Wi-Fi Channel เดียวกัน
- `DOOR_OPEN_ALERT_S` ตั้งค่าเริ่มต้นใน `config.h` เป็น `15` วินาทีเพื่อให้ถ่ายวิดีโอ Checkpoint ได้ทันเวลา (หลังถ่ายคลิปควรปรับกลับเป็น `60` วินาที)
- สำหรับ Discord Webhook ตั้ง `DISCORD_TLS_INSECURE = 1` ใน `config.h` เพื่อความสะดวก (สามารถเปลี่ยนเป็น `0` และใส่ `DISCORD_ROOT_CA` ใน `secrets.h` ได้)
- Store-and-Forward เก็บใน RAM (`SF_CAPACITY = 300` ช่อง) สำหรับ Phase 1 (รองรับไฟดับข้ามรีบูตด้วย LittleFS ใน Phase 2)
