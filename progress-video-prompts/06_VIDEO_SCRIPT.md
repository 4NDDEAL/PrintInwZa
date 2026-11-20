# 06_VIDEO_SCRIPT.md — สคริปต์วิดีโอ Checkpoint (≤ 2 นาที)

> ไฟล์นี้ **ใช้ได้เลย ไม่ต้องส่งให้ AI**
> ส่ง: MyCourseVille ภายใน **ศุกร์ 20 พ.ย. 2026 23:59** (ช้าเกิน 24 ชม. = −2 คะแนน)
> โจทย์: แสดงข้อมูลไหลครบ **sensor node → gateway → cloud → dashboard**

## แนวคิดหลัก: "ตาม seq เดียวกันข้ามทุกจอ"
ผู้ตรวจต้องเห็นว่า **ข้อมูลชิ้นเดียวกัน** วิ่งผ่านทุกชั้น จึงให้ทุกจอแสดง `seq` และเหตุการณ์ "เปิดประตู" เป็นตัวกระตุ้น
เพราะเปลี่ยนค่าแบบเห็นชัดทันที (light, door, เวลาเปิด, อุณหภูมิค่อย ๆ ขึ้น)

## เตรียมก่อนอัด (checklist)
- [ ] ใช้ **hotspot มือถือ 2.4 GHz** (ไม่ใช่ Wi-Fi มหาลัย) — gateway ต่อเน็ตได้, nodes เจอ channel
- [ ] ตั้ง `DOOR_OPEN_ALERT_S = 15` ชั่วคราว เพื่อให้ Discord alert เกิดในคลิป
- [ ] รันทุกบอร์ดไว้ ≥ 5 นาทีก่อนอัด ให้กราฟ feed มีเส้นย้อนหลัง
- [ ] จอคอม: แบ่ง 4 ช่อง — Serial Node B (ซ้ายบน), Serial Gateway (ขวาบน), NETPIE shadow / `mqtt_monitor.py` (ซ้ายล่าง), Dashboard (ขวาล่าง)
  - Arduino IDE เปิด Serial Monitor ได้ทีละพอร์ตต่อหน้าต่าง → เปิด IDE หลายหน้าต่าง หรือใช้ PuTTY / `pio device monitor`
- [ ] Discord เปิดในมือถือหรือแท็บแยก
- [ ] อัดจอด้วย OBS (Display Capture) + กล้องมือถือถ่ายตู้เย็น; หรือมือถือตัวเดียวถ่ายทั้งตู้และจอ (ถือนิ่ง ๆ)
- [ ] ฟอนต์ Serial Monitor ใหญ่พอให้อ่านออกในวิดีโอ 1080p

## Shot list (รวม ~1:55)

| เวลา | ภาพ | พูด (ไทย) |
|---|---|---|
| 0:00–0:08 | Title card: "Smart Fridge Guard — PrintInwza067" + ชื่อสมาชิก 3 คน + CEDT จุฬาฯ | "สวัสดีครับ กลุ่ม PrintInwza067 โปรเจกต์ Smart Fridge Guard ตู้เย็นเฝ้าระวังด้วย AI" |
| 0:08–0:20 | Block diagram จาก proposal (ไฮไลต์ลูกศรทีละขั้น) | "ระบบมี 2 sensor node ส่งข้อมูลผ่าน ESP-NOW พร้อม ACK ไปที่ gateway แล้ว gateway ส่งขึ้น NETPIE ผ่าน MQTT over TLS และแสดงบน dashboard" |
| 0:20–0:38 | กล้องถ่ายฮาร์ดแวร์จริง: Node A (DS18B20 ในตู้ + แก้วน้ำ, LDR, พัดลม), Node B (MPU6050 ข้างตู้, reed switch ที่ประตู), Gateway (DHT22, PIR) | "Node A วัดอุณหภูมิ 2 จุดกับแสงในตู้ และคุมพัดลม Node B วัดการสั่นของคอมเพรสเซอร์และสถานะประตูด้วย interrupt ส่วน gateway มี DHT22 และ PIR ของตัวเอง" |
| 0:38–1:05 | **ฉากหลัก**: split — คนเปิดประตูตู้เย็น → Serial Node B ขึ้น `ISR … DOOR OPEN seq=…` → Serial Gateway `RX B seq=… -> ACK` และ `PUB … ok` → monitor/NETPIE shadow เห็น `door:1` พร้อม latency → Dashboard indicator ประตูเป็นสีแดง, ตัวนับวินาทีเดิน | "ตอนนี้เปิดประตู — node จับได้ทันทีจาก interrupt, gateway ได้รับ seq เดียวกันและตอบ ACK, ส่งขึ้น NETPIE และ dashboard เปลี่ยนเป็นประตูเปิดภายในประมาณ X วินาที" |
| 1:05–1:20 | Dashboard: อุณหภูมิ t_air ขึ้น, กราฟ feed ย้อนหลัง, pane System health (Node A/B online, PDR) | "ข้อมูลดิบถูกเก็บใน NETPIE feed ดูย้อนหลังได้ และแยก node A กับ B ชัดเจน ตอนนี้ packet delivery rate อยู่ที่ …%" |
| 1:20–1:32 | ประตูค้างครบ 15 วิ → Discord แจ้ง `DOOR_LEFT_OPEN` (ซูมมือถือ) | "ถ้าประตูเปิดค้างเกินเกณฑ์ ระบบแจ้งเตือนทาง Discord" |
| 1:32–1:42 | กดปุ่ม "Fan ON 30 s" บน dashboard → พัดลมใน Node A หมุน (กล้อง) | "และสั่งพัดลมจาก cloud กลับลงไปที่ node ได้ ครบวงทั้งสองทิศ" |
| 1:42–1:55 | การ์ดสรุป: ✅ ทำแล้ว / ⏳ ต่อไป | "สิ่งที่ทำแล้ว: ส่งข้อมูลครบวง, ACK/retry, TLS, แจ้งเตือน ขั้นต่อไปคือเก็บข้อมูลเทรนโมเดล AI ทำนายเวลาฟื้นตัว รันบน ESP32 ด้วย emlearn ขอบคุณครับ" |

> ถ้าเวลาเกิน ตัดฉาก 1:32–1:42 (พัดลม) ก่อน — ฉาก 0:38–1:05 ห้ามตัด เพราะคือสิ่งที่โจทย์ต้องการ

## การ์ดสรุปท้ายคลิป (ข้อความบนจอ)
```
✅ Node A + Node B → Gateway (ESP-NOW + ACK/retry)
✅ Gateway → NETPIE2020 (MQTT over TLS) → Dashboard
✅ Discord alert · คำสั่งพัดลมจาก Dashboard
⏳ Next: เก็บข้อมูลเปิดประตู → เทรนโมเดล → emlearn บน ESP32 (E7)
⏳ Next: OTA demo, ทดสอบต่อเนื่อง 24 ชม., วัด latency/PDR
```

## หลังอัด
- ตัดต่อด้วย CapCut / Clipchamp: เร่งช่วงรอ (เช่นรอ 15 วิ) ได้ แต่ **ใส่ข้อความ "x4 speed"** ให้ซื่อตรง
- ใส่ subtitle ภาษาไทย/อังกฤษสั้น ๆ ช่วยให้ดูชัดถ้าเสียงไม่ชัด
- Export MP4 1080p 30fps, ตรวจความยาว **≤ 2:00** และขนาดไฟล์ตามที่ MyCourseVille รับ
- เก็บไฟล์ CSV จาก `mqtt_monitor.py --csv` ไว้ใช้ทำ metrics ในรายงานภายหลัง

## ถ้าฮาร์ดแวร์ไม่พร้อมครบ (แผนสำรอง)
- Node ใดไม่พร้อม: แสดงอีก node ที่พร้อมให้ครบวง แล้วพูดตรง ๆ ว่า node ไหนยังไม่เสร็จ
- **ห้าม** ใช้ `--simulate` แทนข้อมูลจริงโดยไม่บอก — ถ้าจำเป็นต้องใช้ ให้ขึ้นข้อความ "SIMULATED" บนจอ
