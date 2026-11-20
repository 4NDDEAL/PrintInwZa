# คู่มือติดตั้งและทดสอบ Node B (MPU6050 + Reed Switch ISR + FreeRTOS)

ไฟล์เฟิร์มแวร์: [node_b.ino](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/node_b/node_b.ino) · [config.h](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/node_b/config.h) · [espnow_protocol.h](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/node_b/espnow_protocol.h)

---

## 1. Wiring Checklist

| อุปกรณ์ | ขาอุปกรณ์ | ต่อเข้า ESP32 | หมายเหตุสำคัญ |
|---|---|---|---|
| **MPU6050** | VCC | `3.3V` | — |
| | GND | `GND` | — |
| | SDA | `GPIO21` | — |
| | SCL | `GPIO22` | I²C Address `0x68` (ขา AD0 ปล่อยลอยหรือต่อ GND) |
| **Reed Switch (NO)** | ขาที่ 1 | `GPIO27` | ใช้ `INPUT_PULLUP` ภายใน ไม่ต้องใส่ตัวต้านทานภายนอก |
| | ขาที่ 2 | `GND` | แม่เหล็กใกล้ → ปิดวงจร (`LOW`) = ประตู **CLOSED**, ห่าง → `HIGH` = **OPEN** |

- **เช็ก Reed Switch แบบ NO vs NC ด้วยมัลติมิเตอร์:** ตั้งย่าน Continuity (เสียงปี๊บ) จิ้ม 2 ขาของ Reed Switch — **Normally Open (NO)** จะ **ไม่ดัง** ตอนไม่มีแม่เหล็ก และ **ดังปี๊บ** เมื่อนำแม่เหล็กเข้าใกล้
- **ทริกติด MPU6050:** ใช้เทปสองหน้าแบบบางหรือเทปกาวยึดตัวชิปให้ **แนบสนิทกับผนังตู้เย็นใกล้คอมเพรสเซอร์ด้านหลัง/ด้านล่าง** อย่าให้สายห้อยแกว่งหรือใช้ฟองน้ำหนาเกินไป เพราะฟองน้ำจะซับแรงสั่นจนค่า `vib_rms_g` ต่ำเกินจริง

---

## 2. การตั้งค่า Arduino IDE และอัปโหลด

1. **Board:** `ESP32 Dev Module` (แพ็กเกจ **esp32 by Espressif Systems** เวอร์ชัน **3.x**)
2. **Libraries ที่ต้องติดตั้ง:**
   - `Adafruit MPU6050`
   - `Adafruit Unified Sensor`
   - `Adafruit BusIO`
3. แก้ `GATEWAY_MAC` และ `WIFI_SSID` ใน [config.h](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/node_b/config.h) ให้ตรงกับ Gateway
4. กด **Upload** → เปิด Serial Monitor ที่ **115200 baud**

---

## 3. วิธี Calibrate ค่า Vibration Threshold ภายใน 3 นาที

1. ติด MPU6050 เข้ากับข้างตู้เย็นแล้วเปิด Serial Monitor
2. กดปุ่ม `v` เพื่อเปิดโหมดพิมพ์ค่า `vib_rms` ทุก 1 วินาที
3. **ช่วงที่คอมเพรสเซอร์หยุด (เงียบ):** กดปุ่ม `0` → ระบบจะเก็บค่าเฉลี่ย 30 วินาที (`CAL OFF complete`)
4. **ช่วงที่คอมเพรสเซอร์ทำงาน (สั่น):** กดปุ่ม `1` → ระบบจะเก็บค่าเฉลี่ย 30 วินาที (`CAL ON complete`)
5. เฟิร์มแวร์จะพิมพ์ **`CAL SUGGESTED MIDPOINT THRESHOLD: ... g`** ให้อัตโนมัติ
6. นำค่านั้นไปตั้ง `VIB_ON_THRESHOLD_G` (สูงกว่าจุดกึ่งกลางเล็กน้อย) และ `VIB_OFF_THRESHOLD_G` (ต่ำกว่าจุดกึ่งกลางเล็กน้อยเพื่อทำ Hysteresis) ใน `config.h`

---

## 4. Serial Output ที่คาดหวัง

### เปิด/ปิดประตู (ISR + Debounce 50 ms)
```text
[B  20110] ISR edge detected (edge_ms=20110)
[B  20160] ISR edge -> DOOR OPEN (debounced, latency=50 ms, last_dur=0 ms)
[B  20161] TX DOOR_EVENT seq=15 door=1 edge_ms=20110 latency=51 ms
[B  20173] ACK seq=15 (12 ms)
```

### คอมเพรสเซอร์ทำงาน / ดับ
```text
[B  35000] COMPRESSOR -> ON (vib_rms=0.0214g)
[B  35002] TX NODE_B_DATA seq=30 vib=0.0214 comp=1 door=0 open_ms=0 ev=2
[B  35015] ACK seq=30 (13 ms)
```

### Gateway ปิดอยู่
- จะเห็น `RETRY #1..#3` และ `FAIL seq=… after 3 retries (no ACK)` แต่ `vibTask` และ `doorTask` ยังทำงานต่อได้ตามปกติ ไม่ค้างและไม่รีบูต

---

## 5. คำอธิบายสั้น 5 บรรทัดสำหรับตอบคำถาม Q&A ("ISR + Deferred Processing")

1. เมื่อประตูเปิด/ปิด ขา `GPIO27` จะทริกเกอร์ Interrupt (`onReedIsr`) ที่อยู่ใน `IRAM_ATTR` ทันทีแม้ CPU กำลังทำงานอื่น
2. ใน ISR เราทำให้น้อยที่สุด: จด timestamp, นับ `isrCount`, แล้วปลุก `doorTask` ด้วย `vTaskNotifyGiveFromISR` (ไม่ใช้ `Serial` หรือส่ง ESP-NOW ใน ISR เพราะช้าและเสี่ยง crash/watchdog)
3. `doorTask` ที่มีความสำคัญสูงสุด (Priority 3) จะตื่นขึ้นมา **รอ debounce 50 ms** แล้วอ่านขาซ้ำเพื่อกรองสัญญาณกระเด้งเชิงกล (bounce)
4. ถ้าเป็นขอบจริงจึงอัปเดตสถานะประตูและส่ง `DoorEvent` ไปหัวแถวของ `txQueue`
5. วิธีนี้ทำให้ไม่พลาดเหตุการณ์เปิดประตูเร็ว ๆ ขณะเดียวกัน Wi-Fi/ESP-NOW และงานคำนวณไม่บล็อก Interrupt

---

## 6. Assumptions

- ใช้ Reed Switch แบบ **Normally Open (NO)** ต่อกับ `INPUT_PULLUP` (แม่เหล็กใกล้ = `LOW` = ประตูปิด)
- ตั้งค่า MPU6050 ที่ช่วง `±2 g` เพื่อความละเอียดสูงสุดกับแรงสั่นขนาดเล็กของคอมเพรสเซอร์ และตั้ง DLPF ที่ `21 Hz` เพื่อกรองสัญญาณรบกวนความถี่สูงก่อนสุ่มที่ `200 Hz`
