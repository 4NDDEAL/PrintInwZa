# Smart Fridge Guard

ระบบ ESP32 สามบอร์ด: Node A วัดอุณหภูมิและควบคุมพัดลม, Node B ตรวจประตูและแรงสั่น, Gateway ประมวลผลและเชื่อมต่อ **Blynk Cloud**

เริ่มตั้งค่าที่ [คู่มือ Blynk](cloud/blynk_setup.md) ซึ่งรวมรายการ Virtual Pins, credentials, วิธีอัปโหลด และวิธีใช้เว็บเดิม

## Build

```powershell
pio run -e gateway
pio run -e node_a
pio run -e node_b
cd web
npm test
npm run build
```

Gateway: ใส่ `WIFI_SSID`, `WIFI_PASS`, `BLYNK_TEMPLATE_ID`, `BLYNK_AUTH_TOKEN` ใน `firmware/gateway/secrets.h` ก่อนอัปโหลด (เริ่มจาก `secrets.example.h`)

Node A/B: ใส่ STA MAC ของ Gateway และชื่อ hotspot ใน config.h ของแต่ละ Node ให้ตรงกัน

Cloud module ปัจจุบันอยู่ที่ `firmware/gateway/blynk.cpp`; เอกสารและเครื่องมือ NETPIE เดิมเก็บไว้เพื่ออ้างอิงเท่านั้น
