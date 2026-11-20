> **อัปเดต: โปรเจกต์ย้ายมาใช้ Blynk แล้ว** คู่มือตั้งค่าปัจจุบันอยู่ใน `cloud/blynk_setup.md` เนื้อหา NETPIE ด้านล่างเป็นเอกสารเดิม ไม่ใช้กับเฟิร์มแวร์ปัจจุบัน

# คู่มือจัดหน้า NETPIE Freeboard Dashboard (Smart Fridge Guard)

ออกแบบให้ **อ่านง่าย ชัดเจนในวิดีโอ 1080p** แบ่งเป็น 3 Pane หลัก ครอบคลุมทั้งสถานะปัจจุบัน กราฟย้อนหลัง (Feed) และสุขภาพระบบ (แยก Node A / Node B เพื่อยืนยันคะแนน **Scalability 3 คะแนน**)

> หมายเหตุ: Syntax ของ Datasource / Freeboard UI ที่ควรเช็กซ้ำกับเมนูจริงใน NETPIE2020 จะกำกับไว้ด้วย `verify:`

---

## 1. การสร้าง Datasource ใน NETPIE Freeboard

1. เข้า `portal.netpie.io` → โปรเจกต์ `smart-fridge-guard` → เมนู **Freeboard** (`verify:` หรือ **Dashboards**) → กด **Create Freeboard** ชื่อ `Smart Fridge Guard`
2. ในส่วน **Datasources** กด **ADD**:
   - **Type:** `NETPIE2020` (`verify:` ชื่อ plugin ใน dropdown)
   - **Name:** `fridge`
   - **Device ID / Client ID / Token / Secret:** ใช้ของ Device **`fridge-gw`** (สำหรับอ่าน Shadow/Feed) หรือ `dashboard-viewer` ที่มีสิทธิ์อ่าน Shadow ของ `fridge-gw` (`verify:` ใน NETPIE2020 Freeboard มักผูก datasource กับ Device `fridge-gw` ผ่าน API Key/Token ของโปรเจกต์โดยไม่ชน Client ID MQTT)
   - **Topics / Shadow:** เปิดรับ Shadow update และ Feed (`verify:`)

---

## 2. โครงสร้าง 3 Panes และตั้งค่าทุก Widget

### Pane 1: "ตู้เย็นตอนนี้" (Now)
เป้าหมาย: มองแวบเดียวรู้ว่าประตูเปิดไหม อุณหภูมิอาหารเท่าไร คอมเพรสเซอร์/พัดลมทำงานอยู่ไหม และมีปุ่มสั่งพัดลมจาก Cloud

| Widget Type (`verify:`) | Title | Datasource Expression (`verify:`) | ช่วงค่า / หน่วย / สี |
|---|---|---|---|
| **Gauge** | `t_food (อาหาร/แก้วน้ำ)` | `datasources["fridge"]["shadow"]["t_food"]` *(หรือ `datasources["fridge"].t_food`)* | `0` – `15` °C, Red Zone `> 8` |
| **Gauge** | `t_air (อากาศในตู้)` | `datasources["fridge"]["shadow"]["t_air"]` | `0` – `15` °C, Red Zone `> 8` |
| **Indicator Light** | `ประตูตู้เย็น (Door)` | `datasources["fridge"]["shadow"]["door"] == 1` | ON = **แดง** ("เปิด"), OFF = **เขียว** ("ปิด") |
| **Text** | `ระยะเวลาเปิดประตู` | JS snippet ข้อ 3.1 | หน่วย `วินาที (s)` |
| **Indicator Light** | `คอมเพรสเซอร์ (Comp)` | `datasources["fridge"]["shadow"]["comp"] == 1` | ON = **เขียว**, OFF = เทา |
| **Indicator Light** | `พัดลมหมุนเวียน (Fan)` | `datasources["fridge"]["shadow"]["fan"] == 1` | ON = **ฟ้า/น้ำเงิน**, OFF = เทา |
| **Indicator Light** | `คนอยู่หน้าตู้ (PIR)` | `datasources["fridge"]["shadow"]["pir"] == 1` | ON = เหลือง/ส้ม, OFF = เทา |
| **Text** | `AI: Predicted recovery` | JS snippet ข้อ 3.2 | แสดงเวลาฟื้นตัว หรือ `"model not deployed (phase 2)"` |

#### ปุ่มควบคุม (Buttons) ใน Pane 1 (`verify:` Widget ชื่อ **Button** หรือ **Toggle/Action** ที่ส่ง `@msg/fridge/cmd`)
| ปุ่ม | Topic ที่ Publish | Payload JSON |
|---|---|---|
| **Fan ON 30 s** | `@msg/fridge/cmd` | `{"fan":1,"duration_s":30}` |
| **Fan OFF** | `@msg/fridge/cmd` | `{"fan":0,"duration_s":0}` |
| **Test alert** | `@msg/fridge/cmd` | `{"test_alert":1}` |

---

### Pane 2: "กราฟย้อนหลัง" (History — ใช้ NETPIE Feed)
เป้าหมาย: แสดงว่า Raw Data ถูกเก็บบน Cloud Storage และเรียกดูแนวโน้มย้อนหลังได้ (ต้องรันระบบไว้ ≥ 5 นาทีก่อนอัดวิดีโอเพื่อให้เส้นกราฟชัด)

| Widget Type (`verify:`) | Title | Feed Fields (`verify:`) | ช่วงเวลา / หมายเหตุ |
|---|---|---|---|
| **Feed Chart / Line Graph** | `อุณหภูมิในตู้ (t_food & t_air)` | `t_food`, `t_air` | ย้อนหลัง 1 ชั่วโมง, หน่วย °C, ใส่ 2 เส้นในกราฟเดียว |
| **Feed Chart / Line Graph** | `การสั่นคอมเพรสเซอร์ (vib)` | `vib` | ย้อนหลัง 1 ชั่วโมง, หน่วย `g` (0 – 0.05 g) |
| **Feed Chart / Line Graph** | `สภาพห้อง (room_t & room_h)` | `room_t`, `room_h` | ย้อนหลัง 1 ชั่วโมง, หน่วย °C / %RH |

---

### Pane 3: "สุขภาพระบบ" (System Health — พิสูจน์ Scalability & Metrics)
เป้าหมาย: ให้ผู้ตรวจเห็น Node A และ Node B แยกกันชัดเจน พร้อมค่า `seq`, `age`, `PDR`, `rssi`, `buf`, `uptime_s`

| Widget Type | Title | Expression / JS (`verify:`) | สี / เงื่อนไข |
|---|---|---|---|
| **Text / Status** | `Node A (Temp/LDR/Fan)` | JS snippet ข้อ 3.3 (`age_a_s`) | `< 5 s` = เขียว (ONLINE), `> 30 s` = แดง (OFFLINE) |
| **Text / Status** | `Node B (Vib/Door ISR)` | JS snippet ข้อ 3.3 (`age_b_s`) | `< 5 s` = เขียว (ONLINE), `> 30 s` = แดง (OFFLINE) |
| **Text** | `Packet Seq (A / B)` | `return "A:" + datasources["fridge"]["shadow"]["seq_a"] + " | B:" + datasources["fridge"]["shadow"]["seq_b"];` | ตัวเลขใหญ่ (เทียบกับ Serial Monitor ในวิดีโอ!) |
| **Text / Gauge** | `PDR Node A / B` | `pdr_a`, `pdr_b` | หน่วย `%` (0 – 100%) |
| **Text** | `Store-and-Forward Buffer` | `datasources["fridge"]["shadow"]["buf"]` | `0` = ปกติ, `> 0` = กำลังเก็บชดเชย |
| **Text** | `RSSI / Uptime / FW` | `rssi` (dBm), `uptime_s` (s), `fw` | แสดงเวอร์ชัน `"gw-0.1.0"` |
| **Text** | `Last Alert` | JS snippet ข้อ 3.4 (`alert`) | แสดง `NORMAL` ถ้าว่าง หรือชื่อ Alert สีแดง |

---

## 3. JS Snippets สำหรับ Value Formatting

*(หมายเหตุ: ถ้าโครงสร้าง datasource ใน Freeboard ของคุณเข้าถึงฟิลด์แบบ `datasources["fridge"].t_food` แทน `datasources["fridge"]["shadow"]["t_food"]` ให้แก้ root path ตามตัวอย่างใน Freeboard UI `verify:`)*

### 3.1 ระยะเวลาเปิดประตู (`door_open_s`)
```javascript
var s = datasources["fridge"]["shadow"];
if (!s) return "--";
if (s.door == 1) return "OPEN " + s.door_open_s + " s";
return "Closed";
```

### 3.2 AI Predicted Recovery (`pred_recovery_s`)
```javascript
var v = datasources["fridge"]["shadow"]["pred_recovery_s"];
if (v === undefined || v === null || v < 0) {
  return "model not deployed (phase 2)";
}
return "Recovery ~ " + v + " s";
```

### 3.3 สถานะ Online/Offline ของ Node A และ Node B (`age_a_s` / `age_b_s`)
```javascript
// เปลี่ยน age_a_s เป็น age_b_s สำหรับ Node B
var age = datasources["fridge"]["shadow"]["age_a_s"];
if (age === undefined || age === null) return "WAIT";
if (age <= 5)  return "ONLINE (" + age + "s)";
if (age <= 30) return "STALE (" + age + "s)";
return "OFFLINE (" + age + "s)";
```

### 3.4 Alert Text (`alert`)
```javascript
var a = datasources["fridge"]["shadow"]["alert"];
return (a && a.length > 0) ? ("ALERT: " + a) : "OK (No active alert)";
```
