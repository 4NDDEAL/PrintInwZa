# 03_PROMPT_NODE_B.md — Node B firmware (compressor vibration + door reed ISR)

> **How to use:** open a NEW chat, attach/paste `01_CONTRACT.md` first, then paste everything below the line.
> Owner: Embedded Developer (Sensor Node). Covers course items **E2 (ISR)** and **E4 (ACK/retry)** on the node side.

---

You are a senior ESP32 firmware engineer. Using the attached **01_CONTRACT.md** as the binding spec,
write the complete firmware for **Node B** of "Smart Fridge Guard". Deliver it in ONE response.

## Files to output (complete, compilable)
1. `firmware/node_b/espnow_protocol.h` — exact copy of contract §4.
2. `firmware/node_b/config.h` — pins, intervals, `GATEWAY_MAC`, `WIFI_SSID`, vibration thresholds, debounce.
3. `firmware/node_b/node_b.ino`

## Hardware on Node B (mounted on the side of the fridge)
- MPU6050 on I²C (SDA 21, SCL 22, 0x68) — detects compressor vibration.
- Normally-open reed switch on GPIO27 with `INPUT_PULLUP`; magnet on the door. Magnet near ⇒ LOW ⇒ door closed.

## Architecture (use FreeRTOS explicitly — the instructor will ask about it)
- `vibTask` (priority 2): samples accel at ~200 Hz for a 1 s window using `vTaskDelayUntil`; computes
  `vib_rms_g` = RMS of (|a| − mean|a|) over the window; `comp_on` with ON/OFF thresholds + needs N=3 consecutive
  windows to change state. Configure MPU6050 range ±2 g and DLPF ~21 Hz (comment why).
- **Reed ISR (E2)**: `IRAM_ATTR` handler on `CHANGE` that does ONLY: read `millis()`/level, `xTaskNotifyFromISR`
  (or `xQueueSendFromISR`) to `doorTask`, `portYIELD_FROM_ISR`. No Serial, no ESP-NOW in the ISR.
- `doorTask` (priority 3, highest of app tasks — door events are time-critical): waits on the notification,
  debounces 50 ms (re-read the pin after the window), ignores bounces, updates door state/open-duration/event
  counter, and enqueues a `DoorEvent` for immediate send.
- `txTask` (priority 2): owns ESP-NOW sending and the ACK/retry state machine (contract §4), takes messages from a
  `txQueue`; the recv callback only pushes ACKs into an `ackQueue` (no heavy work in WiFi callbacks).
- Every 1 s `vibTask` (or a timer) enqueues `NodeBData`.
- Write a short comment block at the top explaining every task, its priority, and why (this goes straight into the report).

## Required behaviour
1. Boot banner, own MAC, MPU6050 detect (if missing: keep running door logic and send `vib_rms_g = NAN`, log once).
2. Channel discovery per contract (scan `WIFI_SSID`, set channel, add peer, rescan if no ACK for 10 s).
3. Serial key `v` toggles **vibration calibration mode**: prints `rms` every window so the user can read values with the
   compressor ON vs OFF and set thresholds. Print a suggested threshold = midpoint after 30 s of each state if the
   user presses `1` (compressor running now) and `0` (compressor stopped now).
4. Door logs: `[B <ms>] ISR edge` … `DOOR OPEN (debounced, latency=<edge→send> ms)`. Keep an ISR count vs debounced
   count so bounce filtering is visible.
5. Counters `tx_ok`, `tx_fail`, `retries`, `isr_count`, `door_events`; summary every 30 s.
6. Must keep running if the gateway is off (fail gracefully, retry later, no blocking, no reboot loops).

## After the code, write (in Thai)
- Wiring checklist (reed switch NO vs NC check with a multimeter; MPU6050 mounting tip: hard-mounted with tape/double-sided foam close to compressor).
- Arduino IDE setup + libraries + upload steps.
- How to calibrate the vibration threshold in 3 minutes.
- Expected serial output for: door open/close, compressor on/off, gateway off.
- 5-line explanation of "ISR + deferred processing" a student can say in Q&A.
- Assumptions you made.
