# เริ่มใช้งานบน Mac

ตั้งค่าแล้ว: Template TMPL6wCt89hLu, Blynk SGP1, Wi-Fi pn, Node A/B สแกน pn, เว็บ VITE_MOCK=0 และ Device token

## ก่อน Flash
1. เปิด hotspot pn รหัส printcess แบบ 2.4 GHz
2. ใส่ Discord Webhook URL ของ #printinwza-bottest ใน secrets.h ให้แล้ว ยังไม่ได้ส่งข้อความทดสอบ
3. เปิดโฟลเดอร์นี้ใน VS Code ที่ติดตั้ง PlatformIO หาก Terminal ไม่พบ pio ให้เปิด PlatformIO Core CLI จากเมนู PlatformIO

## Gateway
เสียบ Gateway แล้วรันจากโฟลเดอร์ที่มี platformio.ini:
```bash
pio device list
pio run -e gateway -t upload
pio device monitor -b 115200
```
หากเสียบหลายบอร์ด ให้เพิ่ม --upload-port /dev/cu.ชื่อพอร์ตจริง ตอน upload และ -p /dev/cu.ชื่อพอร์ตจริง ตอน monitor
จด Gateway STA MAC ใน log และแก้ GATEWAY_MAC ของ firmware/node_a/config.h และ firmware/node_b/config.h ให้ตรงก่อน Flash Node (ค่าปัจจุบันยังเป็น 38:3E:51:47:F1:B0 จากโปรเจกต์เดิม)
ตรวจ Wi-Fi, เวลา และ MQTT; Device ต้อง Online จึงถือว่าเชื่อม cloud สำเร็จ

## Node B และ Node A
กด Ctrl+C ออกจาก monitor ก่อนย้ายสาย USB จาก Gateway แล้วจ่ายไฟ Gateway ผ่านอะแดปเตอร์
```bash
pio run -e node_b -t upload
# ทำเมื่อ Node A ประกอบเสร็จ
pio run -e node_a -t upload
```
หลัง Flash ย้าย Node ไป power bank และต่อ Gateway กลับ Mac เพื่อเปิด monitor อีกครั้ง

## เว็บ
```bash
cd web
npm ci
npm run dev
```
เปิด URL ที่ Vite แสดงใน Terminal (ปกติ http://localhost:5173)
ใช้ .env.local ที่เตรียมไว้แล้ว ไม่ต้องคัดลอกตัวอย่างทับ
หากเคยใช้โหมดจำลองมาก่อน ให้เปิด http://localhost:5173/?mock=0 เพื่อบังคับโหมด cloud เพราะ localStorage อาจจำโหมด mock ไว้; .env.local มีลำดับความสำคัญสูงกว่า token ใน sessionStorage

## ตรวจระบบและถ่ายคลิป
- เปิด hotspot → Gateway → Node B และรอแพ็กเก็ต/seq_b เพิ่ม
- ถ่าย Blynk Online และ Gateway log
- ถ่ายเว็บแสดงข้อมูลจากบอร์ดจริง ไม่ใช่ MOCK DATA
- สาธิตเหตุการณ์จาก Node B ตามวงจรจริง แล้วดู event บนเว็บ
- ถ่าย Discord แจ้งเตือนหลังทดสอบจากบอร์ดสำเร็จแล้วเท่านั้น
- ยังไม่ได้ทดสอบกับบอร์ดจริงหรือยืนยันข้อมูล live จากเครื่องนี้

## ข้อมูลสำคัญ
ZIP นี้มี Wi-Fi password, Blynk token และ OTA password สำหรับใช้งานส่วนตัว ห้ามเผยแพร่ ZIP หรือ build เว็บนี้เป็นเว็บสาธารณะ เพราะ VITE_* จะฝังอยู่ใน JavaScript
Discord TLS ใช้ค่าจากโปรเจกต์เดิม DISCORD_TLS_INSECURE=1 (ยังไม่ตรวจ certificate); ไม่ได้เปลี่ยนพฤติกรรมนี้
Blynk UI รุ่นที่ตั้งค่าไม่มีช่อง Max length จึงยังไม่ได้กำหนด 1024/512 ตามคู่มือเดิม

## ผลตรวจจากเครื่องเตรียมไฟล์
- เว็บ npm run build ผ่าน และ npm test ผ่าน 26 tests
- Firmware ยัง compile ไม่สำเร็จ: ดาวน์โหลด toolchain ติด SSL certificate verification แม้ลองใช้ system CA bundle แล้ว
- ไม่ได้ Flash USB, ตรวจ sensor live หรือทดสอบส่ง Discord
