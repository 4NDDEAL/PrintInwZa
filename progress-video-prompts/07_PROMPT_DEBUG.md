# 07_PROMPT_DEBUG.md — แม่แบบขอให้ AI ช่วยแก้บั๊ก (ประหยัด token)

> ใช้เมื่อโค้ดจาก 02–05 compile ไม่ผ่านหรือทำงานไม่ถูก
> **เปิดแชตใหม่** แนบ `01_CONTRACT.md` + ไฟล์โค้ดที่มีปัญหา **เฉพาะไฟล์นั้น** แล้วกรอกด้านล่าง
> เคล็ดลับประหยัด token: ส่ง log แค่ 30–60 บรรทัดรอบจุดที่พัง ไม่ต้องส่งทั้งหมด

---

You are debugging part of "Smart Fridge Guard" (spec: attached 01_CONTRACT.md). Find the root cause and give the
smallest correct fix. Do not rewrite unrelated code.

**Board / file:** `<node_a | node_b | gateway | mqtt_monitor.py | dashboard>` — `<file name>`
**Arduino-ESP32 core version:** `<e.g. 3.1.1>`   **Library versions (if relevant):** `<...>`
**What I did:** `<steps, e.g. powered gateway first, then node B, opened door>`
**Expected:** `<...>`
**Actual:** `<...>`
**Compiler error or serial log (trimmed):**
```
<paste here>
```
**Already tried:** `<...>`

Answer format (Thai explanation, English code):
1. Root cause in 1–3 sentences (point to the exact line/function).
2. The fix as a unified diff or full replacement of the affected function only.
3. How to verify it's fixed (exact serial output to expect).
4. If more info is needed, list exactly which log lines or measurements to collect — max 3 items.
