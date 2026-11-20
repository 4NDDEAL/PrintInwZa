> **อัปเดต: โปรเจกต์ย้ายมาใช้ Blynk แล้ว** คู่มือตั้งค่าปัจจุบันอยู่ใน `cloud/blynk_setup.md` เนื้อหา NETPIE ด้านล่างเป็นเอกสารเดิม ไม่ใช้กับเฟิร์มแวร์ปัจจุบัน

# คู่มือใช้งาน `tools/mqtt_monitor.py`

สคริปต์ CLI สำหรับติดตามข้อมูลสดจาก NETPIE2020, วัด **End-to-End Latency (`now - ts`)**, บันทึก CSV สำหรับทำ Quantitative Metrics, ส่งคำสั่งทดสอบพัดลม, และจำลองข้อมูล (`--simulate`) สำหรับทดสอบ Dashboard ก่อนฮาร์ดแวร์เสร็จ

ไฟล์: [mqtt_monitor.py](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/tools/mqtt_monitor.py) · [requirements.txt](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/tools/requirements.txt) · [.env.example](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/tools/.env.example)

---

## 1. ติดตั้ง Dependencies

```powershell
pip install -r tools/requirements.txt
```

## 2. ตั้งค่า Credentials (เฉพาะเมื่อต่อ NETPIE จริง)

คัดลอก `tools/.env.example` ไปเป็น `.env` (ในโฟลเดอร์โปรเจกต์หรือ `tools/`) แล้วใส่ค่าของ Device **`dashboard-viewer`** (ห้ามใช้ของ `fridge-gw` เพราะ Client ID ชนกันจะเตะ Gateway หลุด!):

```env
NETPIE_CLIENT_ID=...
NETPIE_TOKEN=...
NETPIE_SECRET=...
```

---

## 3. คำสั่งใช้งาน

### 3.1 ดูข้อมูลสด + วัด Latency + เก็บ CSV + สรุปสถิติเมื่อกด Ctrl+C
```powershell
python tools/mqtt_monitor.py --csv metrics.csv --stats
```

### 3.2 จำลองข้อมูลขึ้น NETPIE ทุก 2 วินาที (ใช้ทดสอบ Dashboard ก่อนบอร์ดเสร็จ)
```powershell
python tools/mqtt_monitor.py --simulate --stats
```

### 3.3 ทดสอบจำลองแบบ Offline ไม่ต้องต่อ NETPIE (Dry-run)
```powershell
python tools/mqtt_monitor.py --simulate --offline --count 5 --stats --csv test.csv
```

### 3.4 ส่งคำสั่งเปิดพัดลม 30 วินาที หรือยิง Test Alert แล้วออกทันที
```powershell
python tools/mqtt_monitor.py --cmd "{\"fan\":1,\"duration_s\":30}"
python tools/mqtt_monitor.py --cmd "{\"test_alert\":1}"
```
