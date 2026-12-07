# คู่มือติดตั้งและทดสอบ Node A (DS18B20 ×2, LDR, พัดลม 5V)

ไฟล์เฟิร์มแวร์: [node_a.ino](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/node_a/node_a.ino) · [config.h](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/node_a/config.h) · [espnow_protocol.h](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/node_a/espnow_protocol.h)

---

## 1. Wiring Checklist

| อุปกรณ์ | ขาอุปกรณ์ | ต่อเข้า ESP32 | หมายเหตุสำคัญ |
|---|---|---|---|
| **DS18B20 ×2** (ขนานกันบนบัสเดียว) | VCC (แดง) | `3.3V` | — |
| | GND (ดำ) | `GND` | — |
| | DQ (เหลือง/ขาว) | `GPIO27` | **ต้องมีตัวต้านทาน Pull-up `4.7 kΩ` ระหว่าง `GPIO27` กับ `3.3V`** |
| **LDR Module** (เอาต์พุตแอนะล็อก) | VCC | `3.3V` | — |
| | GND | `GND` | — |
| | AO | `GPIO34` | **ต้องใช้ขา ADC1 (GPIO32–39) เท่านั้น** |
| **5V DC Fan + NPN (S8050/2N2222)** | ขาควบคุม | `GPIO25` → `R 1 kΩ` → **Base (B)** | ห้ามต่อพัดลมตรงเข้า GPIO เด็ดขาด |
| | พัดลมขั้วบวก (`+`, แดง) | `5V` (VIN/แหล่งจ่าย 5V) | กราวด์ต้องร่วมกับ ESP32 (`GND`) |
| | พัดลมขั้วลบ (`-`, ดำ) | **Collector (C)** ของ NPN | **Emitter (E)** ต่อ `GND` |
| | **ไดโอด 1N4007** (คร่อมพัดลม) | ขั้ว **Cathode (แถบสีเทา)** → `5V`, **Anode** → **Collector (C)** | ป้องกันแรงดันย้อนกลับ (Flyback) ทำลายทรานซิสเตอร์ |

> **ทำไมต้องใช้ขา ADC1 (GPIO34) สำหรับ LDR?**
> บน ESP32 ขา **ADC2** (เช่น GPIO0, 2, 4, 12–15, 25–27) ใช้ตัวควบคุมร่วมกับวิทยุ **Wi-Fi / ESP-NOW** เมื่อเปิด `WiFi.mode(WIFI_STA)` และ `esp_now_init()` แล้ว `analogRead()` บน ADC2 จะล้มเหลวหรืออ่านเพี้ยน ขา **ADC1 (GPIO32–39)** จึงเป็นทางเดียวที่อ่านค่าแอนะล็อกได้เสถียรพร้อม ESP-NOW

---

## 2. การตั้งค่า Arduino IDE และอัปโหลด

1. **Board:** `ESP32 Dev Module` (แพ็กเกจ **esp32 by Espressif Systems** เวอร์ชัน **3.x** — ทดสอบคอมไพล์ผ่านบน `3.3.9`)
2. **Libraries ที่ต้องติดตั้ง (Library Manager):**
   - `OneWire`
   - `DallasTemperature`
3. **นำ MAC Address ของ Gateway มาใส่ `config.h`:**
   - แฟลชและเปิด Serial Monitor ของ **Gateway** ที่ `115200` baud ก่อน
   - ก๊อปบรรทัด `[GW ...] Gateway STA MAC: AA:BB:CC:DD:EE:FF`
   - แก้ `#define GATEWAY_MAC {0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF}` และ `#define WIFI_SSID "ชื่อ Hotspot ของคุณ"` ใน [config.h](file:///C:/Coding/CEDT/InClass/Y2T1/embedded/Project/firmware/node_a/config.h)
4. กด **Upload** → เปิด Serial Monitor ที่ **115200 baud**

---

## 3. วิธีระบุหัววัด DS18B20 ตัวไหนเป็น `air` / `food`

- ตอนเปิดเครื่องครั้งแรก ถ้ายังไม่ได้แก้ `DS_ADDR_AIR` / `DS_ADDR_FOOD` ใน `config.h` บอร์ดจะพิมพ์รายชื่อ ROM address 8 ไบต์ของทั้ง 2 ตัวพร้อมอุณหภูมิ และใช้ตัว index 0 = air, 1 = food ชั่วคราว
- เอามือกุมหัววัดตัวที่ต้องการให้เป็น `food` (ตัวที่จะจุ่มแก้วน้ำ) แล้วกด Reset → สังเกตตัวที่อุณหภูมิสูงกว่า จากนั้นก๊อป `{0x.., ...}` ไปใส่ใน `DS_ADDR_AIR` และ `DS_ADDR_FOOD` ใน `config.h`

---

## 4. Serial Output ที่คาดหวัง

### กรณี Gateway ปิดอยู่ (Retry + Fail แบบไม่ค้างเซนเซอร์)
```text
[A  2100] TX NODE_A_DATA seq=1 t_air=27.50 t_food=26.81 ldr=310 light=0 fan=0 (periodic)
[A  2405] RETRY #1 seq=1
[A  2855] RETRY #2 seq=1
[A  3605] RETRY #3 seq=1
[A  3755] FAIL seq=1 after 3 retries (no ACK)
```

### กรณี Gateway เปิดอยู่ (รับ ACK ปกติ)
```text
[A  12034] TX NODE_A_DATA seq=12 t_air=4.81 t_food=5.10 ldr=310 light=0 fan=0 (periodic)
[A  12046] ACK seq=12 (12 ms)
```

---

## 5. Self-Test Checklist

- [ ] **LDR:** กดปุ่ม `c` ใน Serial Monitor เพื่อดูค่า `raw` / `norm` → ส่องไฟฉายใส่ LDR ค่า `light` ต้องเปลี่ยนเป็น `1` และส่งแพ็กเกจทันที (`light_change`); ถ้าค่า `raw` ลดลงเวลาสว่างแต่ `LDR_INVERT` กลับทาง ให้สลับ `LDR_INVERT` ระหว่าง `1` กับ `0` ใน `config.h`
- [ ] **DS18B20:** จับหัววัดด้วยมือ → ค่า `t_air` หรือ `t_food` ค่อย ๆ เพิ่มขึ้น; ถ้าถอดสายหัววัดต้องขึ้น `NAN` และเตือนครั้งเดียวไม่ spam
- [ ] **พัดลม:** กดปุ่ม `f` ใน Serial Monitor → พัดลมหมุนและดับเองเมื่อครบ 30 วินาที (และรับคำสั่งจาก Gateway ได้เมื่อทดสอบรวมระบบ)

---

## 6. Assumptions

- โมดูล LDR ส่วนใหญ่ (แบบ 3/4 ขาที่มีวงจรแบ่งแรงดันต่อ LDR ลง GND) ค่า ADC ดิบจะ **ลดลง** เมื่อสว่าง จึงตั้ง `#define LDR_INVERT 1` เป็นค่าเริ่มต้นเพื่อให้ค่า `norm` เพิ่มขึ้นเมื่อสว่าง (ปรับเป็น `0` ได้ในบรรทัดเดียว)
- พัดลม 5V ทำงานแบบ ON/OFF ผ่านทรานซิสเตอร์ NPN (active HIGH ที่ `GPIO25`) และมี Hard Failsafe `FAN_MAX_ON_S = 600` วินาทีป้องกันพัดลมเปิดค้างถาวร
