# 00_README.md — ชุด Prompt สำหรับ Checkpoint Video (Smart Fridge Guard)

**เป้าหมาย:** วิดีโอ ≤ 2 นาที แสดง **sensor node → gateway → cloud → dashboard**
**ส่ง:** MyCourseVille ภายใน **ศุกร์ 20 พ.ย. 2026 23:59** (เหลือ ~4 วัน)

ชุดนี้แยกงานเป็นไฟล์ prompt อิสระ แต่ละไฟล์ส่งให้ AI คนละแชต/คนละไอดีได้
ทุก prompt อ้างอิง **สัญญากลาง `01_CONTRACT.md`** (รูปแบบข้อความ ESP-NOW, ขา, topic NETPIE, ชื่อ field)
จึงต่อกันติดแม้จะสร้างแยกกัน

## ไฟล์ทั้งหมด

| ไฟล์ | ส่งให้ AI? | ใครรับผิดชอบ (ตาม proposal) | ได้อะไรออกมา |
|---|---|---|---|
| `01_CONTRACT.md` | แนบ **ทุกครั้ง** | ปัญญ์ (System Architect) | สเปกกลาง — ห้ามแก้ระหว่างทางถ้าไม่จำเป็น |
| `02_PROMPT_NODE_A.md` | ✅ | ณัฐเจษฎ์ | เฟิร์มแวร์ Node A (DS18B20×2, LDR, พัดลม) |
| `03_PROMPT_NODE_B.md` | ✅ | ณัฐเจษฎ์ | เฟิร์มแวร์ Node B (MPU6050, reed ISR, FreeRTOS) |
| `04_PROMPT_GATEWAY.md` | ✅ | ปัญญ์ | เฟิร์มแวร์ Gateway (FreeRTOS, ESP-NOW, MQTT/TLS, Discord, store-and-forward, OTA) |
| `05_PROMPT_NETPIE_DASHBOARD.md` | ✅ | วนัชพร | ตั้งค่า NETPIE, shadow schema, dashboard, Discord, `mqtt_monitor.py` |
| `06_VIDEO_SCRIPT.md` | ❌ ใช้ได้เลย | ทุกคน | shot list + บทพูด + checklist อัดวิดีโอ |
| `07_PROMPT_DEBUG.md` | ✅ เมื่อมีบั๊ก | ทุกคน | แม่แบบถามแก้บั๊กแบบประหยัด token |
| `08_PROMPT_WEB_DASHBOARD.md` | ✅ (Antigravity) | วนัชพร | เว็บ dashboard ของเราเอง (React + MQTT WebSocket) ทำเป็น 4 เฟส มีโหมด mock ใช้ได้ก่อนฮาร์ดแวร์เสร็จ |

## วิธีใช้ (ต่อ 1 prompt)
1. เปิด **แชตใหม่** (ไอดีไหนก็ได้ — Claude, ChatGPT ฯลฯ; ถ้ามีโมเดลแรงสุดให้ใช้กับ `04_PROMPT_GATEWAY.md`)
2. แนบ/วาง `01_CONTRACT.md` ก่อน
3. วางเนื้อหาของ prompt (ส่วนใต้เส้น `---`)
4. ถ้าคำตอบโดนตัด พิมพ์: `continue from where you stopped, same file, no repetition`
5. เอาไฟล์ที่ได้ไปวางตามโครง repo ใน contract §3 แล้ว **commit ด้วยบัญชีของคนที่รับผิดชอบส่วนนั้น** (M8: ต้องมี commit ของทุกคน)

## ลำดับและแผน 4 วัน (ทำขนานกันได้)

| วัน | ปัญญ์ (Gateway) | ณัฐเจษฎ์ (Nodes) | วนัชพร (Cloud/Dashboard) |
|---|---|---|---|
| จ. 16 | รัน `04` → gateway ต่อ hotspot + NETPIE ได้ | รัน `03` → Node B ISR/vibration ทำงานใน Serial | รัน `05` → สร้าง device, schema, Discord webhook |
| อ. 17 | ESP-NOW รับจาก Node B + ACK | รัน `02` → Node A + พัดลม | Dashboard ด้วย `mqtt_monitor.py --simulate` |
| พ. 18 | รวมระบบ: A + B + GW + dashboard ข้อมูลจริง | ติดตั้งบนตู้เย็นจริง, calibrate LDR/vibration | ปรับ dashboard กับข้อมูลจริง, ซ้อมตามสคริปต์ `06` |
| พฤ. 19 | **อัดวิดีโอ** ตาม `06` | | ตัดต่อ |
| ศ. 20 | **ส่งก่อนเที่ยง** (เผื่อ upload ช้า) | | |

> จุดตายที่พบบ่อยที่สุด: **ESP-NOW channel ไม่ตรงกับ router/hotspot** และ **ใช้ ADC2 ตอนเปิด Wi-Fi** — contract เขียนวิธีกันไว้แล้ว อย่าข้าม

## เช็กลิสต์ "พร้อมอัด"
- [ ] Serial Node A/B แสดง `TX … seq=… ` ตามด้วย `ACK`
- [ ] Serial Gateway แสดง `RX A/B seq=…` และ `PUB shadow ok`
- [ ] NETPIE portal เห็น shadow เปลี่ยนสด
- [ ] Dashboard: ประตูเปลี่ยนสีภายในไม่กี่วินาทีหลังเปิดตู้, Node A/B online ทั้งคู่
- [ ] Discord ได้รับ alert ทดสอบ
- [ ] `secrets.h` **ไม่อยู่ใน git** (`git status` ต้องไม่เห็น)

## หมายเหตุตามเกณฑ์วิชา
- **AI tool declaration (§4.6):** จดว่าใช้ AI ตัวไหน กับไฟล์ไหน (เช่น "Gateway firmware generated with Claude from 04_PROMPT_GATEWAY.md, then modified by …") — ต้องใส่ในรายงานตอนท้าย และ **ทุกคนต้องอธิบายโค้ดส่วนตัวเองได้** ใน Q&A → อ่านคอมเมนต์หัวไฟล์ที่ AI เขียนเรื่อง task/priority/ISR ให้เข้าใจ
- เก็บ prompt ชุดนี้ไว้ใน repo (`docs/prompts/`) ได้ เป็นหลักฐานการใช้ AI ที่ดี
- โมเดล AI (E7/M4) **ยังไม่ต้องมี** ใน checkpoint นี้ — gateway ส่ง `pred_recovery_s = -1` และวิดีโอบอกว่าเป็นขั้นต่อไป
- โค้ดเก็บตัวนับ PDR / latency / uptime ไว้แล้ว → ใช้ทำ Quantitative Metrics (IV) ได้ภายหลัง
