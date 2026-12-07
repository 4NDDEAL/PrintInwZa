# Phase 2 AI — Recovery Prediction & Smart Fan Control

ระบบ AI ของ **Smart Fridge Guard** ประกอบด้วย 2 ส่วนหลัก:

## ส่วนที่ 1: เก็บข้อมูลจริงและสร้างชุดข้อมูลเทรน (`random-training` + Dataset Prep)

1. **บน ESP32 Gateway (`FAN_MODE_TRAIN` / `reason = 3`)**:
   - สลับเข้าโหมดเก็บข้อมูลเทรนได้ 2 วิธี:
     - **Serial Monitor**: กด `x` (toggle `TRAIN`) หรือ `a` (วน `RULE` → `AI` → `TRAIN`)
     - **MQTT (`@msg/fridge/cmd`)**: ส่ง `{"fan_mode":"train"}` หรือ `{"training_mode":1}`
   - เมื่อปิดประตูตู้เย็น Gateway จะสุ่มเปิดพัดลม 50/50 (`reason = 3`, ระยะเวลา 15–60 วินาที) แล้วติดตามเวลาที่ `t_air` ลดลงกลับมาเย็น
   - เมื่อฟื้นตัวเสร็จจะพิมพ์ Serial:
     `[GW ...] RECOVERY_LOG t_air=... t_food=... room_t=... room_h=... door_open_s=... comp=... fan=... fan_dur_s=... mode=... recovery_s=...`
     และส่ง event `ev: "recovery_log"` ไปที่ `@msg/fridge/event`

2. **ดึงข้อมูลจาก MQTT / Serial / Web CSV**:
   ```bash
   # เก็บ shadow + recovery_log สดจาก NETPIE
   python tools/mqtt_monitor.py --csv tools/ai/data/raw_telemetry.csv --episodes-csv tools/ai/data/episodes_live.csv

   # แปลงข้อมูลจริง (หรือผสมกับ bootstrap) เป็น episodes.csv
   python tools/ai/prepare_dataset.py --csv tools/ai/data/raw_telemetry.csv tools/ai/data/episodes_live.csv
   # หรือดึงจาก Serial log
   python tools/ai/prepare_dataset.py --serial-log gateway_serial.log
   ```

---

## ส่วนที่ 2: เทรนโมเดล AI และรันบน ESP32 Gateway (`ai_models.h`)

1. **เทรนและ Export เป็น C99 Header (`firmware/gateway/ai_models.h`)**:
   ```bash
   python tools/ai/train_model.py
   ```
   จะได้โมเดล Random Forest 2 ตัวฝังใน `firmware/gateway/ai_models.h` (ไม่ต้องติดตั้ง library C เพิ่ม):
   - **`AI_REC` (`RandomForestRegressor`)**: ทำนาย `pred_recovery_s` (วินาที) จาก 7 ฟีเจอร์ `[t_air, t_food, room_t, room_h, door_open_s, comp, fan_dur_s]` โดย `fan_dur_s` คือจำนวนวินาทีที่เปิดพัดลมหลังปิดประตู (0 = ไม่เปิด)
   - **`AI_FAN` (`RandomForestClassifier`)**: ทำนายความน่าจะเป็นที่ควรเปิดพัดลม `P(should_fan_on)` จาก 6 ฟีเจอร์

2. **การทำงานบน ESP32 (`firmware/gateway/rules.cpp`)**:
   - `predictRecoverySeconds()` คำนวณค่า `pred_recovery_s` จริงส่งขึ้น NETPIE shadow (หน้าเว็บจะขึ้น badge `AI Live` แทน `Phase 2`)
   - ในโหมด `FAN_MODE_AI` (ค่าเริ่มต้น): Gateway เรียก `ai_recommend_fan()` เพื่อเทียบเวลาคืนความเย็นแบบปิดพัดลม vs เปิดพัดลม (`gain_s = pred_off - pred_on`) ร่วมกับ `P(should_fan_on)` แล้วสั่งเปิดพัดลมด้วย `reason = 2` (`ai`) พร้อมระยะเวลาที่ AI เลือก (`15–60` วินาที)

### AI เลือกระยะเวลาเปิดพัดลมอย่างไร
ทุกครั้งที่ปิดประตู Gateway จะถามโมเดล `AI_REC` ว่า "ถ้าเปิดพัดลม d วินาที จะกลับมาเย็นในกี่วินาที" สำหรับ d = 0, 15, 20, …, 60 แล้วเลือก d ที่ทำให้
`เวลาคืนความเย็นที่ทำนาย + 0.2 × d` ต่ำที่สุด (`AI_FAN_COST_PER_S` คือค่าปรับการเปิดพัดลมนานเกินจำเป็น)
- อากาศอุ่นมาก → พัดลมเปิดนานขึ้น (สูงสุด 60 วิ)
- อุ่นนิดเดียว → เปิดสั้น ๆ แค่พอให้ถึงเป้าหมาย
- เย็นอยู่แล้ว (`t_air < 5.3°C`) → ไม่เปิด

ผลประเมินใน `data/model_metrics.json` → `fan_duration` เทียบกับคำตอบที่ดีที่สุดจาก simulator บน 400 สถานการณ์ที่โมเดลไม่เคยเห็น และเทียบกับกฎเดิมที่เปิดตายตัว 30 วิ

3. **ทดสอบ Pipeline (Unit Tests)**:
   ```bash
   pytest -v tools/ai/test_ai_pipeline.py
   ```
