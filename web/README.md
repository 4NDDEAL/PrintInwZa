> **อัปเดต: โปรเจกต์ย้ายมาใช้ Blynk แล้ว** คู่มือตั้งค่าปัจจุบันอยู่ใน `cloud/blynk_setup.md` เนื้อหา NETPIE ด้านล่างเป็นเอกสารเดิม ไม่ใช้กับเฟิร์มแวร์ปัจจุบัน

# Smart Fridge Guard — Web Dashboard (`web/`)

เว็บแดชบอร์ดสำหรับระบบ **Smart Fridge Guard** (ตู้เย็นเฝ้าระวังด้วย AI) ตามสัญญากลาง `progress-video-prompts/01_CONTRACT.md` §7 และสเปก `progress-video-prompts/08_PROMPT_WEB_DASHBOARD.md`

## 1. เริ่มใช้งานอย่างรวดเร็ว (โหมดจำลองข้อมูล Mock)

สามารถรันดูหน้าเว็บและทดสอบทุกสถานะ (`OK` / `WARNING` / `ALERT` / `NO DATA` + คำสั่งพัดลม + กราฟ + CSV) ได้ทันทีโดยยังไม่ต้องต่อบอร์ด ESP32 หรือ NETPIE:

```bash
cd web
npm install
npm run dev
```

เปิดเบราว์เซอร์ไปที่ `http://localhost:5173/?mock=1` (หรือเปิด `http://localhost:5173/` โดยตรง — ถ้ายังไม่ใส่ค่า `.env.local` ระบบจะเข้าสู่โหมดจำลองอัตโนมัติพร้อมป้าย **MOCK DATA** และสามารถกดสลับระหว่าง **Mock** กับ **Cloud** ได้ที่แถบด้านบนตลอดเวลา หรือกรอก Credential ของ `dashboard-viewer` ในฟอร์มบนหน้าเว็บได้ทันที)

## 2. เชื่อมต่อข้อมูลจริงจาก NETPIE2020

1. คัดลอกไฟล์ตัวอย่าง:
   ```bash
   cp .env.local.example .env.local
   ```
2. ในหน้า NETPIE2020 Portal (`portal.netpie.io`) ให้สร้าง Device แยกชื่อ **`dashboard-viewer`** (คนละตัวกับ `fridge-gw` ของ ESP32) แล้วนำค่า **Client ID**, **Token**, **Secret** มาใส่ใน `web/.env.local`:
   ```env
   VITE_MOCK=0
   VITE_NETPIE_CLIENT_ID=...
   VITE_NETPIE_TOKEN=...
   VITE_NETPIE_SECRET=...
   VITE_GATEWAY_DEVICE_ID=fridge-gw
   ```
3. ตรวจสอบว่าไฟล์ `.env.local` ถูกกันไว้ใน `.gitignore` แล้ว (`git status` ต้องไม่เห็น `.env.local`)

> **หมายเหตุด้านความปลอดภัย (Security Note):**
> แอปพลิเคชันที่ทำงานบนเบราว์เซอร์ฝั่ง Client (Static Web App) ไม่สามารถซ่อนค่า Credential (`Token` / `Secret`) จาก DevTools ของผู้ใช้ได้ 100% จึง **ห้าม** ใช้ Credential ของ Gateway (`fridge-gw`) บนหน้าเว็บโดยเด็ดขาด (เพราะ Client ID ซ้ำจะเตะ Gateway ออกจากระบบ และเสี่ยงถูกควบคุมอุปกรณ์อื่น) ให้สร้าง Device `dashboard-viewer` แยกต่างหากและจำกัดสิทธิ์ให้น้อยที่สุดเท่าที่จำเป็น; ใน Phase 4 สามารถเพิ่ม Backend Proxy ขนาดเล็กเพื่อซ่อน Key ทั้งหมดได้

> **จุดที่ควร `verify:` บน NETPIE2020 Portal / `docs.netpie.io`:**
> - **WebSocket URL:** `wss://mqtt.netpie.io:443/mqtt`
> - **Cross-device Shadow:** หาก `dashboard-viewer` อ่าน Shadow ข้าม Device ผ่าน `@shadow/data/updated` ไม่ได้ ให้ตั้งสิทธิ์ Project/Alias ใน NETPIE หรือให้ Gateway mirror JSON ไปยัง `@msg/fridge/shadow` (โค้ด subscribe ทั้งคู่ไว้ให้แล้ว) รวมถึง REST fallback `GET https://api.netpie.io/v2/device/shadow/data?alias=<VITE_GATEWAY_DEVICE_ID>`
> - **Feed REST API:** `POST https://api.netpie.io/v2/feed/api/v1/datapoints/query` พร้อม Header `Authorization: Device <CLIENT_ID>:<TOKEN>` (หากเบราว์เซอร์ติด CORS บนโดเมนที่ Deploy ให้ดูการตั้งค่า Feed API หรือใช้กราฟสะสมข้อมูลสดในเซสชันเป็นตัวสำรองอัตโนมัติ)

## 3. ทดสอบ Unit Test และ Build

```bash
cd web
npm run lint    # ตรวจโค้ด TypeScript และกฎ React Hooks
npm test        # รัน Vitest ทดสอบ deriveStatus, latency และ CSV export
npm run build   # ตรวจ TypeScript และสร้างไฟล์ Production ใน web/dist/
```

### ขนาด JavaScript หลังแยกหน้า `#/day`

ผล `npm run build` วันที่ 7 ธันวาคม 2026 (ขนาด minified):

| ไฟล์ | ก่อนแก้ | หลังแก้ |
| --- | ---: | ---: |
| JS หลัก | 759.34 kB | 742.37 kB |
| SensorDayPage (โหลดเมื่อเปิดหน้า) | รวมในไฟล์หลัก | 20.34 kB |

หน้าแดชบอร์ดสดยังใช้ Recharts จึงยังมีคำเตือน chunk หลักเกิน 500 kB
หากต้องการแยกไลบรารีต่อ แนะนำทดลองเพิ่มใน `defineConfig` ของ `vite.config.ts`:

```ts
build: {
  rollupOptions: {
    output: {
      manualChunks: {
        'vendor-react': ['react', 'react-dom'],
        'vendor-charts': ['recharts'],
      },
    },
  },
},
```

ตัวอย่างนี้ยังไม่ได้เปิดใช้; ควร build และตรวจทั้ง `#/` กับ `#/day` หลังเปิดใช้
การแยก vendor ช่วยแบ่งไฟล์และ cache แต่ไม่ได้ทำให้ขนาดดาวน์โหลดรวมลดลงเอง

## 4. วิธี Deploy ขึ้นเว็บสาธารณะ (สำหรับใช้เปิดบนมือถือและถ่ายวิดีโอ)

### วิธี A: Vercel (แนะนำ — เร็วและฟรี)
1. Push โค้ดขึ้น GitHub (ตรวจให้แน่ใจว่าไม่มี `.env.local` หรือ `secrets.h`)
2. เข้า [vercel.com](https://vercel.com) → **Add New Project** → เลือก Repo นี้
3. ตั้งค่า **Root Directory** เป็น `web` (Framework Preset: `Vite`, Build Command: `npm run build`, Output Directory: `dist`)
4. ใส่ Environment Variables ในหน้า Vercel Project Settings (`VITE_MOCK=0`, `VITE_NETPIE_CLIENT_ID`, `VITE_NETPIE_TOKEN`, `VITE_NETPIE_SECRET`, `VITE_GATEWAY_DEVICE_ID` — หรือ `VITE_MOCK=1` สำหรับลิงก์เดโม)
5. กด **Deploy** แล้วนำลิงก์ HTTPS ไปเปิดบนมือถือเพื่อสแกน/อัดวิดีโอได้ทันที

### วิธี B: GitHub Pages
1. ตั้งค่า `VITE_BASE_PATH="/<ชื่อ-repo>/"` ตอน build:
   ```bash
   cd web
   VITE_BASE_PATH="/smart-fridge-guard/" npm run build
   ```
2. อัปโหลดโฟลเดอร์ `web/dist/` ขึ้น GitHub Pages (หรือใช้ GitHub Actions `actions/upload-pages-artifact`)
