# คู่มือตั้งค่า Discord Webhook สำหรับ Smart Fridge Guard

ใช้สำหรับรับแจ้งเตือนแบบ Real-time เมื่อเกิดเหตุการณ์ผิดปกติจาก Gateway (`DOOR_LEFT_OPEN`, `COMPRESSOR_STOPPED`, `TEMP_HIGH`, `NODE_OFFLINE`)

---

## 1. สร้างช่องและ Webhook ใน Discord

1. เปิด Discord Server ของกลุ่ม → กด **`+`** ข้าง Text Channels → สร้างช่องชื่อ `#fridge-alerts`
2. กดไอคอนฟันเฟือง (**Edit Channel**) ข้างช่อง `#fridge-alerts`
3. ไปที่ **Integrations** → **Webhooks** → กด **New Webhook**
4. ตั้งชื่อเช่น `Smart Fridge Guard` → กด **Copy Webhook URL**
   - URL จะมีหน้าตาประมาณ `https://discord.com/api/webhooks/1234567890/AbCdEf...`

> **คำเตือนด้านความปลอดภัย:** ห้าม commit Webhook URL ลง Git เด็ดขาด! ให้นำไปใส่เฉพาะในไฟล์ `firmware/gateway/secrets.h` ตรง `#define DISCORD_WEBHOOK_URL "..."` (ไฟล์ `secrets.h` ถูก ignore ไว้ใน `.gitignore` แล้ว)

---

## 2. รูปแบบข้อความแจ้งเตือนที่ใช้ในระบบ

Gateway (`firmware/gateway/rules.cpp`) ส่งข้อความแบบมี Emoji + Alert Code + เวลา/ค่าสำคัญ เช่น:

- `🚨 [DOOR_LEFT_OPEN] Fridge door left open for 62 s (t_food=7.9 C)`
- `🔥 [TEMP_HIGH] t_food=8.45 C (> 8.0 C for > 5 min)`
- `⚠️ [COMPRESSOR_STOPPED] Compressor off > 45 min while door closed`
- `📵 [NODE_OFFLINE] Node B offline (35 s without packets)`
- `✅ [TEST_ALERT] Smart Fridge Guard webhook OK (triggered by Serial CLI)`

*(แต่ละ Alert จะยิงครั้งเดียว และจะไม่ยิงซ้ำจนกว่าสภาพผิดปกติจะหายไปแล้วเกิดใหม่อีกครั้ง พร้อม rate limit ≥ 5 วินาทีต่อโพสต์)*

---

## 3. ทดสอบ Webhook จากเครื่อง PC ก่อนต่อบอร์ด

รันคำสั่งด้านล่างใน PowerShell หรือ Terminal (แทนที่ `YOUR_WEBHOOK_URL` ด้วย URL ที่ก๊อปมา):

### Windows PowerShell
```powershell
$url = "YOUR_WEBHOOK_URL"
$body = @{ content = "🚨 [DOOR_LEFT_OPEN] ประตูตู้เย็นเปิดค้าง 62 วินาที • t_food 7.9°C • 14:32:05 (TEST)" } | ConvertTo-Json
Invoke-RestMethod -Uri $url -Method Post -ContentType "application/json; charset=utf-8" -Body $body
```

### curl (Git Bash / macOS / Linux)
```bash
curl -X POST "YOUR_WEBHOOK_URL" \
  -H "Content-Type: application/json" \
  -d '{"content":"🚨 [DOOR_LEFT_OPEN] ประตูตู้เย็นเปิดค้าง 62 วินาที • t_food 7.9°C • 14:32:05 (TEST)"}'
```

หากสำเร็จ ข้อความทดสอบจะเด้งเข้าช่อง `#fridge-alerts` ทันที และบน Gateway สามารถกดปุ่ม `t` ใน Serial Monitor หรือส่ง MQTT `{"test_alert":1}` ไปที่ `@msg/fridge/cmd` เพื่อทดสอบจากบอร์ดจริงได้เช่นกัน
