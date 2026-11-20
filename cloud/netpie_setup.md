> **อัปเดต: โปรเจกต์ย้ายมาใช้ Blynk แล้ว** คู่มือตั้งค่าปัจจุบันอยู่ใน `cloud/blynk_setup.md` เนื้อหา NETPIE ด้านล่างเป็นเอกสารเดิม ไม่ใช้กับเฟิร์มแวร์ปัจจุบัน

# คู่มือตั้งค่า NETPIE2020 (Smart Fridge Guard)

ใช้สำหรับ **NETPIE2020** (`https://portal.netpie.io`, NECTEC) เท่านั้น (ไม่ใช้ระบบ microgear เก่า)
> หมายเหตุ: ตำแหน่งปุ่มหรือคำเรียกในหน้าเว็บที่อาจเปลี่ยนตามอัปเดตของพอร์ทัล จะกำกับว่า `verify:` ให้ตรวจเทียบกับหน้าเว็บจริงอีกครั้ง

---

## 1. สร้าง Project และ Device หลัก (`fridge-gw`)

1. เข้า `https://portal.netpie.io` แล้ว Login
2. ไปที่ **Projects** → กด **Create Project** → ตั้งชื่อ `smart-fridge-guard`
3. เข้าโปรเจกต์ `smart-fridge-guard` → ไปที่แท็บ **Devices** → กด **Create Device** (`verify:` ชื่อปุ่ม `+ Create` / `Add Device`)
4. ตั้งชื่อ Device ว่า `fridge-gw`
5. กดเปิดดูรายละเอียดของ `fridge-gw` → คัดลอกค่า 3 ตัวนี้:
   - **Client ID**
   - **Token**
   - **Secret**
6. นำค่าทั้ง 3 ตัวไปใส่ในไฟล์ `firmware/gateway/secrets.h` (คัดลอกมาจาก `secrets.example.h`):
   ```c
   #define NETPIE_CLIENT_ID "..."
   #define NETPIE_TOKEN     "..."
   #define NETPIE_SECRET    "..."
   ```
   > **สำคัญ:** ห้าม commit `secrets.h` ลง Git เด็ดขาด! เช็กด้วย `git status` ต้องไม่เห็น `secrets.h`

---

## 2. สร้าง Device ตัวที่สอง (`dashboard-viewer`) — แยก Credential

1. ในโปรเจกต์ `smart-fridge-guard` เดียวกัน → สร้าง Device เพิ่มอีกตัวชื่อ `dashboard-viewer`
2. ใช้ **Client ID / Token / Secret ของ `dashboard-viewer`** สำหรับ:
   - สคริปต์ `tools/mqtt_monitor.py` (ใส่ใน `.env`)
   - Freeboard / Dashboard Datasource (ตามข้อกำหนด `verify:`)
3. **ทำไมต้องแยก Device:**
   - ในโปรโตคอล MQTT ถ้ามี 2 ไคลเอนต์ต่อเข้า Broker `mqtt.netpie.io` ด้วย **Client ID เดียวกัน** ไคลเอนต์ใหม่จะ **เตะ Gateway ออกจากระบบ (kick offline)** ทันที
   - การแยก Device ยังจำกัดสิทธิ์ได้ว่า `dashboard-viewer` มีสิทธิ์อ่าน/สั่งเฉพาะที่จำเป็น

*(ใน NETPIE2020 `verify:` ตรวจสอบแท็บ **Permissions / Groups** ของ Device ให้ `dashboard-viewer` สามารถ subscribe `@msg/fridge/#` / `@shadow/#` และ publish `@msg/fridge/cmd` ได้)*

---

## 3. ตั้งค่า Device Shadow Schema และเปิด Feed Storage (M5)

1. เข้าหน้า Device `fridge-gw` → แท็บ **Shadow** → กด **Schema** (หรือ **Edit Schema**) `verify:`
2. คัดลอกเนื้อหาทั้งหมดจากไฟล์ `cloud/netpie_shadow_schema.json` ไปวางแล้วกด **Save**
   - ฟิลด์ตัวเลขสำคัญที่เปิด `"feed": true` ไว้แล้ว: `t_air`, `t_food`, `light`, `door`, `door_open_s`, `vib`, `comp`, `fan`, `room_t`, `room_h`, `pdr_a`, `pdr_b`, `buf`, `rssi`
3. **ความสำคัญกับเกณฑ์ M5 (Raw data uploaded to cloud storage):**
   - เมื่อเปิด `feed: true` ใน Shadow Schema ทุกครั้งที่ Gateway publish ไปยัง `@shadow/data/update` ตัว NETPIE2020 จะบันทึกค่าดิบลง Cloud Time-series Storage (Feed) ให้อัตโนมัติ ทำให้ Freeboard วาดกราฟย้อนหลังได้
   - **การอ่าน/Export ข้อมูลย้อนหลัง (REST API / Portal):**
     - ในหน้า Portal สามารถดูกราฟ/ตาราง Feed ของ Device `fridge-gw` ได้โดยตรง (`verify:` แท็บ **Feed** ในหน้า Device)
     - ผ่าน HTTP REST API ของ NETPIE2020 (`verify:` endpoint `https://api.netpie.io/v2/device/feed/<device_id>` โดยส่ง Header `Authorization: Device <CLIENT_ID>:<TOKEN>` — ตรวจสอบ path และ query parameter ล่าสุดที่ `https://docs.netpie.io`)

---

## 4. วิธีดูข้อมูลสดใน Portal (พิสูจน์ขั้นตอน `Gateway → Cloud`)

1. เปิดหน้า Device `fridge-gw` → แท็บ **Shadow**
2. รัน Gateway ให้เชื่อมต่อ Wi-Fi และ NETPIE (`mqtt.netpie.io:8883`) สำเร็จ (Serial ขึ้น `PUB shadow ok ...`)
3. กดปุ่ม **Refresh** หรือดูหน้า Shadow สด (`verify:` auto-refresh / WebSocket view) จะเห็น JSON `t_air`, `t_food`, `door`, `seq_a`, `seq_b`, `age_a_s`, `age_b_s` เปลี่ยนทุก ~3 วินาที
4. ทดลองเปิดประตูตู้เย็น → ค่า `door` จะเปลี่ยนเป็น `1` และ `seq_b` เพิ่มทันที

---

## 5. ข้อจำกัดแพ็กเกจฟรี (Free Tier) และช่วงเวลาส่งที่แนะนำ

- **Broker:** `mqtt.netpie.io` พอร์ต **8883** (MQTT over TLS) — `verify:` ยืนยันพอร์ตและ Root CA ปัจจุบันใน `docs.netpie.io`
- **Free Tier Quota (`verify:` ตรวจสอบโควตาล่าสุดในหน้า Billing / Plan ของ `portal.netpie.io`):**
  - แพ็กเกจฟรีของ NETPIE2020 มีโควตาจำนวนข้อความต่อวัน/เดือน (เช่น หลักหมื่นถึงแสนข้อความ/วัน `verify:`) และระยะเวลาเก็บ Feed ย้อนหลังจำกัด (เช่น 7–30 วัน `verify:`)
  - การตั้ง `PUBLISH_INTERVAL_MS = 3000` (ทุก 3 วินาที) = 20 ข้อความ/นาที = **28,800 ข้อความ/วัน** (เฉพาะช่วงรันทดสอบ/อัดวิดีโอ ~1–2 ชม. จะใช้เพียง ~1,200–2,400 ข้อความ เหลือเฟือสำหรับ Free Tier)
  - **คำแนะนำ:** ช่วงอัดวิดีโอใช้ `3000` ms เพื่อให้ Dashboard ตอบสนองไว; หากจะเปิดทิ้งยาว 24 ชม. เพื่อเก็บสถิติ แนะนำปรับ `PUBLISH_INTERVAL_MS` เป็น `5000` ms หรือ `10000` ms ใน `firmware/gateway/config.h`

---

## 6. วิธีดึง NETPIE Root CA PEM ใส่ใน `secrets.h`

รันคำสั่งนี้ใน Git Bash หรือ Terminal ที่มี OpenSSL:
```bash
openssl s_client -connect mqtt.netpie.io:8883 -showcerts
```
เลื่อนลงไปที่ใบรับรอง **ตัวสุดท้าย** ใน chain (จาก `-----BEGIN CERTIFICATE-----` ถึง `-----END CERTIFICATE-----`) หรือดาวน์โหลด Root CA ของผู้ออกใบรับรอง (เช่น DigiCert / Sectigo / ISRG Root X1 ตามที่ขึ้นใน `s_client`) แล้ววางใน `NETPIE_ROOT_CA` ในไฟล์ `firmware/gateway/secrets.h`
*(เฉพาะตอนทดสอบต่อครั้งแรก ถ้ายังไม่ใส่ Root CA สามารถตั้ง `#define ALLOW_INSECURE_TLS 1` ใน `config.h` ชั่วคราวได้ แล้วค่อยเปลี่ยนกลับเป็น `0` ก่อนอัดวิดีโอ/ส่งงาน)*
