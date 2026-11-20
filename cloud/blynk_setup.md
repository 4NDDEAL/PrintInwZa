# ตั้งค่า Smart Fridge Guard กับ Blynk

เส้นทางปัจจุบัน: Node A/B → ESP-NOW → Gateway → Blynk MQTT/TLS → แอป Blynk และเว็บใน `web/`

## 1. สร้างอุปกรณ์

1. เข้า https://blynk.cloud/ สร้างบัญชีและ Template สำหรับ ESP32 / WiFi
2. สร้าง Device จาก Template แล้วเปิด Device Info เพื่อดู Template ID และ Auth Token
3. ใน `firmware/gateway/secrets.h` ใส่ `WIFI_SSID`, `WIFI_PASS`, `BLYNK_TEMPLATE_ID`, `BLYNK_AUTH_TOKEN` (ดูตัวอย่างใน `secrets.example.h`)
4. เลือก PlatformIO environment `gateway` แล้ว Build/Upload

Gateway ใช้ MQTT พอร์ต 8883, username `device`, password เป็น Auth Token ตรวจ TLS ด้วย CA bundle ของ ESP32 และรอเวลาจาก NTP ก่อนเชื่อมต่อ รองรับ redirect ไป regional server อัตโนมัติ ไม่ต้องใช้ NETPIE credentials หรือดาวน์โหลด Root CA เอง

Node A/B ต้องตั้ง `GATEWAY_MAC` เป็น STA MAC ของ Gateway และ `WIFI_SSID` ให้ตรงกับ hotspot เดียวกัน แล้วอัปโหลดแต่ละ Node ใหม่เมื่อแก้ค่าเหล่านี้

## 2. สร้าง Datastreams ใน Template

ใช้ Virtual Pin และตั้ง **Name ตรงตามตัวพิมพ์ด้านล่าง** เพราะ MQTT อ้างอิง Name ส่วนเว็บ HTTPS อ้างอิงหมายเลข V-pin

| Pin | Name | Type | การใช้งาน |
|---|---|---|---|
| V0 | shadow | String (รองรับ 1024 ตัวอักษร) | JSON ข้อมูลล่าสุดทั้งหมด สำหรับเว็บ |
| V1 | event | String | เหตุการณ์ล่าสุด สำหรับเว็บ/Terminal widget |
| V2 | command | String | เว็บส่ง JSON เช่น `{"fan":1,"duration_s":30}` |
| V3 | replay | String | Snapshot ที่เก็บระหว่างหลุดเน็ต ส่งกลับแบบ timestamped batch |
| V4 | fan_cmd | Integer 0–1 | Switch ในแอปสั่งพัดลม; เปิดครั้งละ 30 วินาที |
| V5 | fan_mode | Integer 1–3 | 1=Rule, 2=AI, 3=Training |

สร้าง datastream ตัวเลขเพิ่มเติมตามตารางด้านล่างเพื่อทำ Gauge/Chart/Value ในแอป Blynk ค่า `null` จากเซนเซอร์ที่ยังไม่พร้อมจะไม่ส่งเข้าช่องตัวเลข แต่จะมี `null` ใน JSON shadow เสมอ ดังนั้นช่องตัวเลขในแอปอาจยังแสดงค่าก่อนหน้า ให้ดู `age_a_s`, `age_b_s` และเวลาล่าสุดประกอบ

| Pin | Name | Type / ช่วงค่าที่แนะนำ |
|---|---|---|
| V6 | t_air | Double -50 ถึง 100 |
| V7 | t_food | Double -50 ถึง 100 |
| V8 | light | Integer 0–1 |
| V9 | door | Integer 0–1 |
| V10 | door_open_s | Integer 0–1000000 |
| V11 | vib | Double 0–20 (ทศนิยมอย่างน้อย 3 ตำแหน่ง) |
| V12 | comp | Integer 0–1 |
| V13 | fan | Integer 0–1 (สถานะจริงจาก Node A) |
| V14 | room_t | Double -50 ถึง 100 |
| V15 | room_h | Double 0–100 |
| V16 | pir | Integer 0–1 |
| V17 | pred_recovery_s | Double -1 ถึง 10000 |
| V18 | anomaly | Integer 0–1 |
| V19 | alert | String |
| V20 | seq_a | Integer 0–65535 |
| V21 | seq_b | Integer 0–65535 |
| V22 | age_a_s | Integer 0–1000000 |
| V23 | age_b_s | Integer 0–1000000 |
| V24 | tx_fail_a | Integer 0–2147483647 |
| V25 | tx_fail_b | Integer 0–2147483647 |
| V26 | pdr_a | Double 0–100 |
| V27 | pdr_b | Double 0–100 |
| V28 | buf | Integer 0–300 |
| V29 | rssi | Integer -127–0 |
| V30 | uptime_s | Integer 0–2147483647 |
| V31 | fw | String |
| V32 | ts | Double 0–9999999999999 (epoch milliseconds) |

ตั้งปุ่มควบคุมให้เขียน V4 ไม่ใช่ V13 เพื่อให้สถานะจริงแยกจากคำสั่ง ไม่เปิด Sync latest value สำหรับ command/fan_cmd เพื่อไม่ให้เล่นคำสั่งเก่าซ้ำหลัง reconnect

ค่าปัจจุบันเริ่มจาก V0–V5 และใช้ `BLYNK_PUBLISH_NATIVE_DATASTREAMS=0` ใน config.h; เว็บอ่าน telemetry ทั้งหมดจาก V0 ได้ เมื่อสร้าง V6–V32 แล้วจึงเปลี่ยนเป็น 1 เพื่อเปิด native batch ค่าเริ่มต้นส่ง snapshot 1 uplink ต่อ 3 วินาที (2 uplink เมื่อเปิด batch) ไม่รวม events/commands/replay ปรับ PUBLISH_INTERVAL_MS หากต้องลดการใช้งาน และปรับเกณฑ์ stale ของเว็บให้เหมาะสมด้วย

## 3. แจ้งเตือน

ใน Template → Events สร้าง code ให้ตรง `door_left_open`, `temp_high`, `compressor_stopped`, `node_offline`, `test_alert` แล้วเปิด notifications ที่ต้องการ ตรวจข้อจำกัดจำนวน events ของแพ็กเกจ Discord webhook เดิมยังใช้งานได้

## 4. เว็บเดิม

รัน `cd web` แล้ว `npm run dev` สลับ Cloud กรอก Server ของ Device (เช่น `sgp1.blynk.cloud` ดูจาก Console) และ Auth Token ตัวเดียวกับ Gateway เว็บใช้ HTTPS จึงไม่แย่ง MQTT connection ของบอร์ด

Token ที่กรอกในฟอร์มเก็บเฉพาะ sessionStorage; ผู้ใช้เบราว์เซอร์มีสิทธิ์อ่านและสั่งอุปกรณ์ด้วย token นี้ เว็บเหมาะสำหรับ prototype ส่วนตัว ไม่ควรฝัง token ในเว็บสาธารณะ หากต้องเผยแพร่หลายผู้ใช้ควรมี backend authentication/proxy

กราฟและ CSV ในเว็บเก็บข้อมูลระหว่างเปิดหน้านี้เท่านั้น (สูงสุด 30,000 samples ประมาณ 25 ชั่วโมงที่ 3 วินาที) ส่วนกราฟย้อนหลังบนคลาวด์ใช้ widget ของ Blynk ข้อมูล event ในเว็บเป็นการ polling เหตุการณ์ล่าสุด จึงอาจพลาดเหตุการณ์ระหว่างรอบ polling; alerts ยังส่งเข้า Blynk Events โดยตรง

## 5. ทดสอบและ monitor

- Gateway Serial ควรขึ้น `MQTT/TLS connected!` ตามด้วย `PUB shadow ok`
- หากเห็น `WAIT NTP` แสดงว่ายังไม่ได้เวลาจาก Internet จึงยังไม่เริ่ม TLS; ตรวจ Hotspot มี Internet และใช้งาน DNS/UDP 123 ได้ โค้ดสลับเซิร์ฟเวอร์ NTP ทุก 30 วินาที หากรอ 15 วินาทีแล้วยังไม่ได้เวลา จะลองอ่าน `Date` จาก HTTP HEAD ของ Google ผ่าน TCP 80 โดยไม่ส่ง Token จากนั้นใช้เวลา UTC เพื่อเชื่อม Blynk พร้อมตรวจใบรับรอง TLS ตามเดิม เวลาสำรองนี้ไม่ได้ยืนยันความถูกต้องด้วยการเข้ารหัสเช่นเดียวกับ SNTP ที่ใช้อยู่ ถ้าสำเร็จจะเห็น `HTTP time synced!` และ `Clock ready!` ก่อนเชื่อม MQTT ใช้ regional broker `sgp1.blynk.cloud` สำหรับบัญชี SGP1
- Node B ควรขึ้น ACK เมื่อ Gateway MAC และ WiFi channel ถูกต้อง
- เปิดประตู ตรวจ V9=1, JSON V0 และหน้าเว็บเปลี่ยนสถานะ
- สั่ง V4=1 หรือปุ่มในเว็บ ตรวจ `fan` จาก Node A กลับมาเป็น 1 ก่อนถือว่าพัดลมทำงานจริง
- ถอดเน็ต/ต่อใหม่ ตรวจ node sensing ยังทำงาน, reconnect และ store-and-forward
- `python tools/blynk_monitor.py --csv telemetry.csv` อ่าน telemetry ผ่าน HTTPS โดยไม่เตะ Gateway ออกจาก MQTT

ยังต้องทดสอบ end-to-end กับบัญชี Blynk และฮาร์ดแวร์จริงหลังใส่ token การคอมไพล์ผ่านไม่ยืนยันการตั้งค่า Template/Datastream หรือสิทธิ์บน Cloud

อ้างอิง: [MQTT authentication](https://docs.blynk.io/en/blynk.cloud-mqtt-api/device-mqtt-api/authentication), [Datastreams](https://docs.blynk.io/en/blynk.cloud-mqtt-api/device-mqtt-api/datastreams), [Events](https://docs.blynk.io/en/blynk.cloud-mqtt-api/device-mqtt-api/events), [HTTPS API](https://docs.blynk.io/en/blynk.cloud/device-https-api/get-multiple-datastream-values)
