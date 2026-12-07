# 02_PROMPT_NODE_A.md — Node A firmware (fridge temperature, light, fan)

> **How to use:** open a NEW chat (any account), attach/paste `01_CONTRACT.md` first, then paste everything
> below the line. Owner: Embedded Developer (Sensor Node).

---

You are a senior ESP32 firmware engineer. Using the attached **01_CONTRACT.md** as the binding spec,
write the complete firmware for **Node A** of "Smart Fridge Guard". Deliver it in ONE response.

## Files to output (complete, compilable)
1. `firmware/node_a/espnow_protocol.h` — exact copy of contract §4.
2. `firmware/node_a/config.h` — pins (§6), intervals (§5), `GATEWAY_MAC`, `WIFI_SSID` (for channel scan only),
   LDR thresholds, DS18B20 addresses (see below), fan failsafe, debug flags.
3. `firmware/node_a/node_a.ino`

## Hardware on Node A
- 2× DS18B20 waterproof on one OneWire bus (GPIO27, 4.7 kΩ pull-up): one in **air**, one in a **glass of water** (food proxy).
- LDR module analog out on GPIO34 (ADC1). Fridge lamp on ⇒ door open.
- 5 V DC fan through NPN transistor on GPIO25 (actuator).

## Required behaviour
1. **Boot**: print banner, own MAC, list every DS18B20 address found with its current temperature, and say which
   one is configured as air/food. If `config.h` addresses are all-zero, fall back to bus index 0 = air, 1 = food and
   print a hint: "hold one probe in your hand, the one that warms up is …, copy its address into config.h".
2. **Channel discovery** per contract §4 (scan for `WIFI_SSID`, set channel, add gateway peer). Rescan if no ACK for 10 s.
3. **Temperatures**: non-blocking DS18B20 (`setWaitForConversion(false)`, 12-bit, request → read after 750 ms).
   `-127`/disconnected ⇒ `NAN` + one warning line (not spam).
4. **Light**: read LDR averaged over 8 samples; `light_on` with hysteresis (`LDR_ON_THRESHOLD`, `LDR_OFF_THRESHOLD`);
   note in a comment whether the module's AO goes up or down with light and make the direction configurable
   (`LDR_INVERT`). Print raw values in a `CALIBRATE` mode toggled by serial key `c`.
5. **Send** `NodeAData` every 2 s and immediately when `light_on` changes, with ACK/retry exactly per contract
   (150 ms timeout, 3 retries, backoff, same seq, `flags bit0` on retry). Implement the retry state machine without
   blocking sensing (e.g., a small pending-TX struct checked from `loop()`, or a dedicated FreeRTOS task + queue).
6. **Fan (actuator)**: on `MSG_FAN_CMD` from the gateway → ACK it → set fan; if `duration_s > 0`, auto-off after it
   (safety timeout, required by course safety rules for moving parts). Hard failsafe: fan never runs longer than
   `FAN_MAX_ON_S` (default 600) without a fresh command. Serial key `f` toggles the fan locally for testing.
   Report actual fan state in the next `NodeAData`.
7. **Counters**: `tx_ok`, `tx_fail`, `retries`; print a one-line summary every 30 s.
8. **Logs** exactly in contract §10 style (`[A  <ms>] TX … / ACK … / RETRY … / FAIL …`).
9. Validate incoming packets (ver/type/len, sender MAC == gateway) before acting.

## After the code, write (in Thai)
- Wiring checklist incl. transistor/diode orientation and why ADC1 is required.
- Arduino IDE setup: board "ESP32 Dev Module", core 3.x, libraries to install, upload steps.
- How to get the gateway MAC and put it into `config.h`.
- Expected serial output when the gateway is OFF (retries/fails) and ON (ACKs).
- Quick self-test list: open/close fridge → `light` flips; hand on probe → temp rises; `f` → fan spins.
- Assumptions you made.
