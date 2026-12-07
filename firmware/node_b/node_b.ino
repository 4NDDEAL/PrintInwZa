/**
 * Smart Fridge Guard — Node B Firmware
 * Hardware: ESP32 + MPU6050 (I2C SDA=21, SCL=22) + Reed Switch NO (GPIO27, INPUT_PULLUP)
 * Protocol: ESP-NOW with app-level ACK/retry (see espnow_protocol.h / 01_CONTRACT.md)
 *
 * =============================================================================
 * FreeRTOS Task Architecture (for Report & Q&A)
 * =============================================================================
 * | Task     | Core | Prio | Stack | Period / Trigger        | Responsibility & Why |
 * |----------|------|------|-------|-------------------------|----------------------|
 * | doorTask | Any  |  3   | 4096  | Event-driven (Reed ISR) | Highest app priority so door state transitions are captured immediately. Debounces 50 ms after ISR edge, updates door state/duration/events, and pushes DoorEvent to front of txQueue. |
 * | vibTask  | Any  |  2   | 4096  | 5 ms (200 Hz) via vTaskDelayUntil | Deterministic sampling of MPU6050 (+/-2g, DLPF 94 Hz, per-axis RMS) over 1 s windows (200 samples). Computes vib_rms_g, applies hysteresis + 3-window compressor filter, and queues NodeBData every 1 s. |
 * | txTask   | Any  |  2   | 4096  | Event-driven (txQueue)  | Sole owner of ESP-NOW transmission, seq numbering, ACK/retry state machine (150 ms timeout, 3 retries with 150/300/600 ms backoff), and Wi-Fi channel rescan on 10 s ACK loss. |
 * | Arduino  |  1   |  1   | 8192  | 50 ms polling           | Handles Serial CLI calibration/stats keys ('v','1','0','s','h') and 30 s metrics summary without blocking sensor or radio tasks. |
 * =============================================================================
 */

#include <Arduino.h>
#include <WiFi.h>
#include <Wire.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <esp_timer.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include <math.h>
#include <Preferences.h>

#include "config.h"
#include "espnow_protocol.h"

// -----------------------------------------------------------------------------
// Hardware & RTOS Primitives
// -----------------------------------------------------------------------------
static const uint8_t kGatewayMac[6] = GATEWAY_MAC;
static const uint32_t kRetryBackoffs[MAX_TX_RETRIES] = {
  RETRY_BACKOFF_1_MS, RETRY_BACKOFF_2_MS, RETRY_BACKOFF_3_MS
};

Adafruit_MPU6050 mpu;
static bool mpuAvailable = false;
static uint8_t mpuAddress = MPU6050_ADDR;
static uint32_t lastMpuInitMs = 0;

static TaskHandle_t      doorTaskHandle = nullptr;
static TaskHandle_t      vibTaskHandle  = nullptr;
static TaskHandle_t      txTaskHandle   = nullptr;
static QueueHandle_t     txQueue        = nullptr;
static QueueHandle_t     ackQueue       = nullptr;
static SemaphoreHandle_t stateMutex     = nullptr;

typedef struct {
  uint8_t  type;
  union {
    NodeBData bData;
    DoorEvent doorEv;
  } payload;
} TxItem;

typedef struct {
  uint8_t  mac[6];
  AckMsg   ack;
  uint32_t rxMs;
} AckItem;

// -----------------------------------------------------------------------------
// Shared State (protected by stateMutex where accessed across tasks)
// -----------------------------------------------------------------------------
static volatile uint32_t isrCount          = 0;
static volatile uint32_t lastIsrEdgeMs     = 0;

static uint8_t  doorOpen          = 0;     // 0 = closed (LOW), 1 = open (HIGH)
static uint32_t doorOpenedAtMs    = 0;
static uint16_t doorEvents        = 0;

static uint8_t  currentChannel    = DEFAULT_WIFI_CHANNEL;
static uint16_t txSeq             = 0;
static uint32_t lastAckRxMs       = 0;

// Vibration & calibration state
static volatile bool     vibCalMode        = false;
static volatile bool     calCollectOn      = false;
static volatile bool     calCollectOff     = false;
static uint32_t          calStartMs        = 0;
static double            calSum            = 0.0;
static uint32_t          calCount          = 0;
static bool              hasCalOnMean      = false;
static bool              hasCalOffMean     = false;
static float             calOnMean         = 0.0f;
static float             calOffMean        = 0.0f;

// Active compressor thresholds: start from config.h, replaced by a saved/new calibration.
static volatile float    vibOnThrG         = VIB_ON_THRESHOLD_G;
static volatile float    vibOffThrG        = VIB_OFF_THRESHOLD_G;
static Preferences       vibPrefs;

static void loadVibThresholds() {
  if (!vibPrefs.begin("vibcal", true)) return;
  float on = vibPrefs.getFloat("on", NAN);
  float off = vibPrefs.getFloat("off", NAN);
  vibPrefs.end();
  if (isfinite(on) && isfinite(off) && on > off && off > 0.0f) {
    vibOnThrG = on;
    vibOffThrG = off;
    Serial.printf("[B  %lu] VIB thresholds loaded from calibration: ON>=%.5fg OFF<=%.5fg\n",
                  millis(), on, off);
  } else {
    Serial.printf("[B  %lu] VIB thresholds default: ON>=%.5fg OFF<=%.5fg (press [1]/[0] to calibrate)\n",
                  millis(), (float)vibOnThrG, (float)vibOffThrG);
  }
}

static void saveVibThresholds(float on, float off) {
  vibOnThrG = on;
  vibOffThrG = off;
  if (vibPrefs.begin("vibcal", false)) {
    vibPrefs.putFloat("on", on);
    vibPrefs.putFloat("off", off);
    vibPrefs.end();
  }
}

static void clearVibThresholds() {
  if (vibPrefs.begin("vibcal", false)) {
    vibPrefs.clear();
    vibPrefs.end();
  }
  vibOnThrG = VIB_ON_THRESHOLD_G;
  vibOffThrG = VIB_OFF_THRESHOLD_G;
}

// Metrics counters
static uint32_t          txOkCount         = 0;
static uint32_t          txFailCount       = 0;
static uint32_t          retryCount        = 0;
static volatile uint32_t macTxOkCount      = 0;
static volatile uint32_t macTxFailCount    = 0;

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------
static void formatMac(const uint8_t *mac, char *out, size_t outSize) {
  snprintf(out, outSize, "%02X:%02X:%02X:%02X:%02X:%02X",
           mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

// Only setup(), then vibTask, access Wire/MPU (never the Wi-Fi callback or ISR).
static bool readMpuRegister(uint8_t address, uint8_t reg, uint8_t &value) {
  Wire.beginTransmission(address);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0 || Wire.requestFrom(address, (uint8_t)1) != 1) {
    return false;
  }
  value = (uint8_t)Wire.read();
  return true;
}

static bool readMpuAxes(float &ax, float &ay, float &az) {
  Wire.beginTransmission(mpuAddress);
  Wire.write(0x3B); // ACCEL_XOUT_H: six contiguous acceleration bytes
  if (Wire.endTransmission(false) != 0 || Wire.requestFrom(mpuAddress, (uint8_t)6) != 6) {
    return false;
  }
  uint8_t bytes[6];
  for (uint8_t i = 0; i < sizeof(bytes); ++i) bytes[i] = (uint8_t)Wire.read();
  // initializeMpu() verifies +/-2g, whose sensitivity is 16384 LSB/g.
  ax = (int16_t)((uint16_t)bytes[0] << 8 | bytes[1]) / 16384.0f;
  ay = (int16_t)((uint16_t)bytes[2] << 8 | bytes[3]) / 16384.0f;
  az = (int16_t)((uint16_t)bytes[4] << 8 | bytes[5]) / 16384.0f;
  return isfinite(ax) && isfinite(ay) && isfinite(az);
}

static bool initializeMpu() {
  const uint8_t addresses[] = {MPU6050_ADDR, MPU6050_ADDR == 0x68 ? (uint8_t)0x69 : (uint8_t)0x68};
  Serial.printf("[B  %lu] MPU probe: SDA=GPIO%d level=%d SCL=GPIO%d level=%d\n",
                millis(), PIN_I2C_SDA, digitalRead(PIN_I2C_SDA), PIN_I2C_SCL, digitalRead(PIN_I2C_SCL));
  for (uint8_t address : addresses) {
    Wire.beginTransmission(address);
    uint8_t status = Wire.endTransmission();
    if (status != 0) {
      Serial.printf("[B  %lu] MPU I2C 0x%02X: status=%u (0=OK, 2=address NACK, 5=timeout)\n",
                    millis(), address, status);
      continue;
    }
    uint8_t who = 0;
    if (!readMpuRegister(address, 0x75, who)) {
      Serial.printf("[B  %lu] MPU I2C 0x%02X responds but WHO_AM_I read failed\n", millis(), address);
      continue;
    }
    Serial.printf("[B  %lu] MPU I2C 0x%02X: WHO_AM_I=0x%02X (expected 0x68)\n", millis(), address, who);
    if (who != 0x68 || !mpu.begin(address, &Wire)) continue;
    mpu.setAccelerometerRange(MPU6050_RANGE_2_G);
    mpu.setGyroRange(MPU6050_RANGE_250_DEG);
    // Compressor vibration sits at ~50 Hz (mains) and harmonics; a 21 Hz DLPF removed it.
    // 94 Hz keeps 50 Hz and stays below the 100 Hz Nyquist limit of 200 Hz sampling.
    mpu.setFilterBandwidth(MPU6050_BAND_94_HZ);
    uint8_t range = 0, filter = 0, power = 0;
    if (!readMpuRegister(address, 0x1C, range) || (range & 0x18) != 0 ||
        !readMpuRegister(address, 0x1A, filter) || (filter & 0x07) != 2 ||
        !readMpuRegister(address, 0x6B, power) || (power & 0x40) != 0) {
      Serial.printf("[B  %lu] MPU I2C 0x%02X: configuration verification failed\n", millis(), address);
      continue;
    }
    mpuAddress = address;
    Serial.printf("[B  %lu] MPU6050 detected at 0x%02X (+/-2g, DLPF 94Hz)\n", millis(), address);
    return true;
  }
  Serial.printf("[B  %lu] WARN: MPU6050 unavailable; retry in %lu ms (door/ESP-NOW active)\n",
                millis(), MPU_RETRY_INTERVAL_MS);
  return false;
}

// -----------------------------------------------------------------------------
// Reed Switch ISR (E2: minimal work, IRAM-safe, deferred processing in doorTask)
// -----------------------------------------------------------------------------
void IRAM_ATTR onReedIsr() {
  isrCount = isrCount + 1;
  lastIsrEdgeMs = (uint32_t)(esp_timer_get_time() / 1000ULL);
  BaseType_t higherPriorityTaskWoken = pdFALSE;
  if (doorTaskHandle != nullptr) {
    vTaskNotifyGiveFromISR(doorTaskHandle, &higherPriorityTaskWoken);
    portYIELD_FROM_ISR(higherPriorityTaskWoken);
  }
}

// -----------------------------------------------------------------------------
// ESP-NOW Callbacks (keep minimal; never block or print here)
// -----------------------------------------------------------------------------
void onEspNowRecv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  if (!info || !data || len != (int)sizeof(AckMsg) || ackQueue == nullptr) {
    return;
  }
  const MsgHeader *h = (const MsgHeader *)data;
  if (h->ver != PROTO_VER || h->type != MSG_ACK) {
    return;
  }
  AckItem item;
  memcpy(item.mac, info->src_addr, 6);
  memcpy(&item.ack, data, sizeof(AckMsg));
  item.rxMs = (uint32_t)millis();
  xQueueSend(ackQueue, &item, 0);
}

#if ESP_ARDUINO_VERSION >= ESP_ARDUINO_VERSION_VAL(3, 3, 0)
void onEspNowSent(const wifi_tx_info_t *tx_info, esp_now_send_status_t status) {
  (void)tx_info;
  if (status == ESP_NOW_SEND_SUCCESS) {
    macTxOkCount = macTxOkCount + 1;
  } else {
    macTxFailCount = macTxFailCount + 1;
  }
}
#else
void onEspNowSent(const uint8_t *mac_addr, esp_now_send_status_t status) {
  (void)mac_addr;
  if (status == ESP_NOW_SEND_SUCCESS) {
    macTxOkCount = macTxOkCount + 1;
  } else {
    macTxFailCount = macTxFailCount + 1;
  }
}
#endif

// -----------------------------------------------------------------------------
// Channel Discovery & Peer Setup
// -----------------------------------------------------------------------------
static uint8_t discoverGatewayChannel() {
  uint32_t t0 = millis();
  Serial.printf("[B  %lu] Scanning Wi-Fi for SSID \"%s\"...\n", t0, WIFI_SSID);

  int n = WiFi.scanNetworks(false, true);
  uint8_t foundCh = 0;
  int32_t bestRssi = -999;

  for (int i = 0; i < n; i++) {
    if (WiFi.SSID(i) == WIFI_SSID) {
      int32_t rssi = WiFi.RSSI(i);
      if (rssi > bestRssi) {
        bestRssi = rssi;
        foundCh = (uint8_t)WiFi.channel(i);
      }
    }
  }
  WiFi.scanDelete();

  if (foundCh > 0) {
    Serial.printf("[B  %lu] Found \"%s\" on channel %u (RSSI %ld dBm)\n",
                  millis(), WIFI_SSID, foundCh, (long)bestRssi);
    return foundCh;
  }

  Serial.printf("[B  %lu] WARN: SSID \"%s\" not found, using channel %u\n",
                millis(), WIFI_SSID, currentChannel);
  return currentChannel;
}

static bool configureEspNowChannelAndPeer(uint8_t ch) {
  currentChannel = ch;
  esp_err_t chErr = esp_wifi_set_channel(ch, WIFI_SECOND_CHAN_NONE);
  if (chErr != ESP_OK) {
    Serial.printf("[B  %lu] ERR: esp_wifi_set_channel(%u) failed (%d)\n",
                  millis(), ch, (int)chErr);
  }

  if (esp_now_is_peer_exist(kGatewayMac)) {
    esp_now_del_peer(kGatewayMac);
  }

  esp_now_peer_info_t peer = {};
  memcpy(peer.peer_addr, kGatewayMac, 6);
  peer.channel = ch;
  peer.encrypt = false;

  esp_err_t peerErr = esp_now_add_peer(&peer);
  if (peerErr != ESP_OK) {
    Serial.printf("[B  %lu] ERR: esp_now_add_peer failed (%d)\n", millis(), (int)peerErr);
    return false;
  }

  char macStr[18];
  formatMac(kGatewayMac, macStr, sizeof(macStr));
  Serial.printf("[B  %lu] ESP-NOW ready: channel=%u gateway=%s\n", millis(), ch, macStr);
  return true;
}

// -----------------------------------------------------------------------------
// Task 1: doorTask (Priority 3 — Deferred ISR Processing + 50 ms Debounce)
// -----------------------------------------------------------------------------
static void doorTask(void *pvParams) {
  (void)pvParams;
  for (;;) {
    // Sleep until reed switch ISR fires
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);

    uint32_t edgeMs = lastIsrEdgeMs;
    Serial.printf("[B  %lu] ISR edge detected (edge_ms=%lu)\n", millis(), (unsigned long)edgeMs);

    // Wait debounce window; drain any mechanical bounce notifications during this period
    vTaskDelay(pdMS_TO_TICKS(DOOR_DEBOUNCE_MS));
    ulTaskNotifyTake(pdTRUE, 0);

    // Re-read pin after debounce window (NO reed switch + INPUT_PULLUP: LOW=closed, HIGH=open)
    uint8_t sampledOpen = (digitalRead(PIN_REED) == HIGH) ? 1 : 0;
    uint32_t now = millis();

    bool changed = false;
    uint32_t lastOpenDurMs = 0;

    if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
      if (sampledOpen != doorOpen) {
        changed = true;
        doorOpen = sampledOpen;
        doorEvents++;

        if (doorOpen) {
          doorOpenedAtMs = now;
        } else {
          lastOpenDurMs = (doorOpenedAtMs > 0) ? (now - doorOpenedAtMs) : 0;
          doorOpenedAtMs = 0;
        }
      }
      xSemaphoreGive(stateMutex);
    }

    if (!changed) {
      Serial.printf("[B  %lu] ISR bounce ignored (still %s)\n",
                    now, sampledOpen ? "OPEN" : "CLOSED");
      continue;
    }

    digitalWrite(PIN_LED, sampledOpen ? HIGH : LOW);

    TxItem item = {};
    item.type                         = MSG_DOOR_EVENT;
    item.payload.doorEv.h.ver         = PROTO_VER;
    item.payload.doorEv.h.type        = MSG_DOOR_EVENT;
    item.payload.doorEv.h.node        = NODE_B;
    item.payload.doorEv.h.flags       = 0;
    item.payload.doorEv.door_open     = sampledOpen;
    item.payload.doorEv.edge_ms       = edgeMs;
    item.payload.doorEv.last_open_duration_ms = lastOpenDurMs;

    Serial.printf("[B  %lu] ISR edge -> DOOR %s (debounced, latency=%lu ms, last_dur=%lu ms)\n",
                  now, sampledOpen ? "OPEN" : "CLOSED",
                  (unsigned long)(now - edgeMs), (unsigned long)lastOpenDurMs);

    // Push to front of txQueue so door events bypass queued periodic packets
    if (xQueueSendToFront(txQueue, &item, pdMS_TO_TICKS(50)) != pdTRUE) {
      Serial.printf("[B  %lu] WARN: txQueue full, dropped DoorEvent\n", now);
    }
  }
}

// -----------------------------------------------------------------------------
// Task 2: vibTask (Priority 2 — 200 Hz MPU6050 Sampling + Compressor Hysteresis)
// -----------------------------------------------------------------------------
static void vibTask(void *pvParams) {
  (void)pvParams;

  static float bufX[VIB_WINDOW_SAMPLES];
  static float bufY[VIB_WINDOW_SAMPLES];
  static float bufZ[VIB_WINDOW_SAMPLES];
  uint8_t compOn = 0;
  uint8_t consecCount = 0;
  bool loggedMpuMissing = false;

  TickType_t lastWakeTime = xTaskGetTickCount();
  const TickType_t samplePeriod = pdMS_TO_TICKS(VIB_SAMPLE_PERIOD_MS);

  for (;;) {
    float vibRmsG = NAN;

    if (!mpuAvailable && (millis() - lastMpuInitMs >= MPU_RETRY_INTERVAL_MS)) {
      mpuAvailable = initializeMpu();
      lastMpuInitMs = millis();
      // Initialization contains delays: don't catch up hundreds of samples at once.
      lastWakeTime = xTaskGetTickCount();
      if (mpuAvailable) loggedMpuMissing = false;
    }

    if (mpuAvailable) {
      double sumX = 0.0, sumY = 0.0, sumZ = 0.0;
      bool readOk = true;

      for (int i = 0; i < VIB_WINDOW_SAMPLES; i++) {
        float ax = NAN, ay = NAN, az = NAN;
        // The installed Adafruit getEvent() always returns true, even on an
        // I2C read error. Check transfer status/length before using each sample.
        if (!readMpuAxes(ax, ay, az)) {
          readOk = false;
          break;
        }
        bufX[i] = ax; bufY[i] = ay; bufZ[i] = az;
        sumX += ax; sumY += ay; sumZ += az;
        vTaskDelayUntil(&lastWakeTime, samplePeriod);
      }

      if (readOk) {
        loggedMpuMissing = false;
        // Per-axis AC RMS (gravity/tilt removed by subtracting each axis mean), combined
        // over X/Y/Z. Unlike |a| - mean, this also catches vibration perpendicular to gravity.
        const float mx = (float)(sumX / VIB_WINDOW_SAMPLES);
        const float my = (float)(sumY / VIB_WINDOW_SAMPLES);
        const float mz = (float)(sumZ / VIB_WINDOW_SAMPLES);
        double sumSq = 0.0;
        for (int i = 0; i < VIB_WINDOW_SAMPLES; i++) {
          const float dx = bufX[i] - mx, dy = bufY[i] - my, dz = bufZ[i] - mz;
          sumSq += (double)(dx * dx + dy * dy + dz * dz);
        }
        vibRmsG = sqrtf((float)(sumSq / VIB_WINDOW_SAMPLES));

        // Hysteresis + N consecutive windows to prevent false compressor flips
        if (!compOn) {
          if (vibRmsG >= vibOnThrG) {
            consecCount++;
            if (consecCount >= VIB_HYST_WINDOWS) {
              compOn = 1;
              consecCount = 0;
              Serial.printf("[B  %lu] COMPRESSOR -> ON (vib_rms=%.4fg)\n", millis(), vibRmsG);
            }
          } else {
            consecCount = 0;
          }
        } else {
          if (vibRmsG <= vibOffThrG) {
            consecCount++;
            if (consecCount >= VIB_HYST_WINDOWS) {
              compOn = 0;
              consecCount = 0;
              Serial.printf("[B  %lu] COMPRESSOR -> OFF (vib_rms=%.4fg)\n", millis(), vibRmsG);
            }
          } else {
            consecCount = 0;
          }
        }

        // Calibration printing & 30 s averaging helper
        if (vibCalMode) {
          Serial.printf("[B  %lu] CAL vib_rms=%.5fg comp=%u (ON>=%.5f OFF<=%.5f)\n",
                        millis(), vibRmsG, compOn, (float)vibOnThrG, (float)vibOffThrG);
        }

        if (calCollectOn || calCollectOff) {
          calSum += (double)vibRmsG;
          calCount++;
          if (millis() - calStartMs >= VIB_CAL_DURATION_MS && calCount > 0) {
            float mean = (float)(calSum / (double)calCount);
            if (calCollectOn) {
              calCollectOn = false;
              hasCalOnMean = true;
              calOnMean = mean;
              Serial.printf("[B  %lu] CAL ON complete: mean=%.5fg (%lu windows)\n",
                            millis(), calOnMean, (unsigned long)calCount);
            } else {
              calCollectOff = false;
              hasCalOffMean = true;
              calOffMean = mean;
              Serial.printf("[B  %lu] CAL OFF complete: mean=%.5fg (%lu windows)\n",
                            millis(), calOffMean, (unsigned long)calCount);
            }
            if (hasCalOnMean && hasCalOffMean) {
              float gap = calOnMean - calOffMean;
              if (gap > 0.0f && calOnMean >= calOffMean * 1.3f) {
                // Hysteresis band in the middle of the measured ON/OFF levels.
                float onThr = calOffMean + 0.65f * gap;
                float offThr = calOffMean + 0.35f * gap;
                saveVibThresholds(onThr, offThr);
                Serial.printf("[B  %lu] CAL APPLIED + SAVED: ON>=%.5fg OFF<=%.5fg (measured ON=%.5fg OFF=%.5fg)\n",
                              millis(), onThr, offThr, calOnMean, calOffMean);
              } else {
                Serial.printf("[B  %lu] CAL NOT APPLIED: ON=%.5fg is not clearly above OFF=%.5fg. "
                              "Mount the MPU6050 rigidly on/near the compressor and record again.\n",
                              millis(), calOnMean, calOffMean);
              }
              hasCalOnMean = false;
              hasCalOffMean = false;
            }
          }
        }
      } else {
        vibRmsG = NAN;
        mpuAvailable = false;
        lastMpuInitMs = millis();
        consecCount = 0;
        if (!loggedMpuMissing) {
          loggedMpuMissing = true;
          Serial.printf("[B  %lu] WARN: MPU6050 I2C read failed -> vib=NAN; will retry initialization\n", millis());
        }
      }
    } else {
      // Keep 1 s cadence even when MPU6050 is absent so door status still reports
      vTaskDelayUntil(&lastWakeTime, pdMS_TO_TICKS(VIB_SAMPLE_PERIOD_MS * VIB_WINDOW_SAMPLES));
      if (!loggedMpuMissing) {
        loggedMpuMissing = true;
        Serial.printf("[B  %lu] WARN: MPU6050 not detected -> vib_rms=NAN (door logic active)\n", millis());
      }
    }

    // Snapshot door state safely and enqueue NodeBData
    uint8_t  curDoorOpen   = 0;
    uint32_t curDoorOpenMs = 0;
    uint16_t curDoorEvents = 0;
    uint32_t now           = millis();

    if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
      curDoorOpen   = doorOpen;
      curDoorOpenMs = (doorOpen && doorOpenedAtMs > 0) ? (now - doorOpenedAtMs) : 0;
      curDoorEvents = doorEvents;
      xSemaphoreGive(stateMutex);
    }

    TxItem item = {};
    item.type                        = MSG_NODE_B_DATA;
    item.payload.bData.h.ver         = PROTO_VER;
    item.payload.bData.h.type        = MSG_NODE_B_DATA;
    item.payload.bData.h.node        = NODE_B;
    item.payload.bData.h.flags       = 0;
    item.payload.bData.vib_rms_g     = vibRmsG;
    item.payload.bData.comp_on       = compOn;
    item.payload.bData.door_open     = curDoorOpen;
    item.payload.bData.door_open_ms  = curDoorOpenMs;
    item.payload.bData.door_events   = curDoorEvents;

    if (xQueueSend(txQueue, &item, 0) != pdTRUE) {
      // Drop oldest periodic item if queue backed up
      TxItem dummy;
      xQueueReceive(txQueue, &dummy, 0);
      xQueueSend(txQueue, &item, 0);
    }
  }
}

// -----------------------------------------------------------------------------
// Task 3: txTask (Priority 2 — ESP-NOW Sending + ACK/Retry State Machine)
// -----------------------------------------------------------------------------
static bool sendWithAckRetry(const uint8_t *pktPtr, size_t pktLen, uint8_t expectedType, uint16_t seq) {
  // Drain stale ACKs before starting a new message
  AckItem stale;
  while (xQueueReceive(ackQueue, &stale, 0) == pdTRUE) {}

  uint8_t *mutableBuf = (uint8_t *)pktPtr;
  MsgHeader *hdr = (MsgHeader *)mutableBuf;

  for (uint8_t attempt = 0; attempt <= MAX_TX_RETRIES; attempt++) {
    if (attempt > 0) {
      uint32_t backoffMs = kRetryBackoffs[attempt - 1];
      vTaskDelay(pdMS_TO_TICKS(backoffMs));
      retryCount++;
      hdr->flags |= 0x01;  // bit0 = is_retry (same seq)
      Serial.printf("[B  %lu] RETRY #%u seq=%u\n", millis(), attempt, seq);
    }

    uint32_t txMs = millis();
    esp_now_send(kGatewayMac, pktPtr, pktLen);

    // Wait up to ACK_TIMEOUT_MS for matching app-level ACK
    TickType_t deadline = xTaskGetTickCount() + pdMS_TO_TICKS(ACK_TIMEOUT_MS);
    for (;;) {
      TickType_t nowTick = xTaskGetTickCount();
      if ((int32_t)(deadline - nowTick) <= 0) {
        break;
      }
      AckItem ackItem;
      if (xQueueReceive(ackQueue, &ackItem, deadline - nowTick) == pdTRUE) {
        if (memcmp(ackItem.mac, kGatewayMac, 6) == 0 &&
            ackItem.ack.acked_type == expectedType &&
            ackItem.ack.acked_seq == seq) {
          lastAckRxMs = ackItem.rxMs;
          txOkCount++;
          uint32_t rttMs = ackItem.rxMs - txMs;
          Serial.printf("[B  %lu] ACK seq=%u (%lu ms)\n", millis(), seq, (unsigned long)rttMs);
          return true;
        }
      }
    }
  }

  txFailCount++;
  Serial.printf("[B  %lu] FAIL seq=%u after %u retries (no ACK)\n",
                millis(), seq, MAX_TX_RETRIES);
  return false;
}

static void txTask(void *pvParams) {
  (void)pvParams;
  TxItem item;
  uint32_t lastRescanMs = millis();

  for (;;) {
    if (xQueueReceive(txQueue, &item, pdMS_TO_TICKS(500)) == pdTRUE) {
      uint16_t seq = ++txSeq;
      uint32_t now = millis();

      if (item.type == MSG_DOOR_EVENT) {
        item.payload.doorEv.h.seq = seq;
        item.payload.doorEv.h.ms  = now;
        Serial.printf("[B  %lu] TX DOOR_EVENT seq=%u door=%u edge_ms=%lu latency=%lu ms\n",
                      now, seq, item.payload.doorEv.door_open,
                      (unsigned long)item.payload.doorEv.edge_ms,
                      (unsigned long)(now - item.payload.doorEv.edge_ms));
        sendWithAckRetry((const uint8_t *)&item.payload.doorEv,
                         sizeof(DoorEvent), MSG_DOOR_EVENT, seq);
      } else if (item.type == MSG_NODE_B_DATA) {
        item.payload.bData.h.seq = seq;
        item.payload.bData.h.ms  = now;
        char vibStr[12];
        if (isnan(item.payload.bData.vib_rms_g)) {
          snprintf(vibStr, sizeof(vibStr), "NAN");
        } else {
          snprintf(vibStr, sizeof(vibStr), "%.4f", item.payload.bData.vib_rms_g);
        }
        Serial.printf("[B  %lu] TX NODE_B_DATA seq=%u vib=%s comp=%u door=%u open_ms=%lu ev=%u\n",
                      now, seq, vibStr, item.payload.bData.comp_on,
                      item.payload.bData.door_open,
                      (unsigned long)item.payload.bData.door_open_ms,
                      item.payload.bData.door_events);
        sendWithAckRetry((const uint8_t *)&item.payload.bData,
                         sizeof(NodeBData), MSG_NODE_B_DATA, seq);
      }
    }

    // Channel rescan fallback if no ACK received for 10 s
    uint32_t now = millis();
    if ((now - lastAckRxMs >= CHANNEL_RESCAN_TIMEOUT_MS) &&
        (now - lastRescanMs >= CHANNEL_RESCAN_TIMEOUT_MS)) {
      lastRescanMs = now;
      Serial.printf("[B  %lu] No ACK for %lu ms -> rescanning Wi-Fi channel\n",
                    now, (unsigned long)(now - lastAckRxMs));
      uint8_t ch = discoverGatewayChannel();
      if (ch != currentChannel) {
        configureEspNowChannelAndPeer(ch);
      }
    }
  }
}

// -----------------------------------------------------------------------------
// Stats & Serial CLI
// -----------------------------------------------------------------------------
static void printStats() {
  uint32_t now = millis();
  uint16_t evSnap = 0;
  uint8_t doorSnap = 0;
  if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    evSnap = doorEvents;
    doorSnap = doorOpen;
    xSemaphoreGive(stateMutex);
  }
  Serial.printf("[B  %lu] STATS tx_ok=%lu tx_fail=%lu retries=%lu isr=%lu door_events=%u door=%u ch=%u\n",
                now, (unsigned long)txOkCount, (unsigned long)txFailCount,
                (unsigned long)retryCount, (unsigned long)isrCount,
                evSnap, doorSnap, currentChannel);
}

static void handleSerialCli() {
  while (Serial.available() > 0) {
    int c = Serial.read();
    if (c == 'v' || c == 'V') {
      vibCalMode = !vibCalMode;
      Serial.printf("[B  %lu] Vibration calibration print mode %s\n",
                    millis(), vibCalMode ? "ON" : "OFF");
    } else if (c == '1') {
      calCollectOff = false;
      calCollectOn  = true;
      calStartMs    = millis();
      calSum        = 0.0;
      calCount      = 0;
      Serial.printf("[B  %lu] CAL: recording compressor ON for 30 s...\n", millis());
    } else if (c == '0') {
      calCollectOn  = false;
      calCollectOff = true;
      calStartMs    = millis();
      calSum        = 0.0;
      calCount      = 0;
      Serial.printf("[B  %lu] CAL: recording compressor OFF for 30 s...\n", millis());
    } else if (c == 'x' || c == 'X') {
      clearVibThresholds();
      Serial.printf("[B  %lu] VIB calibration cleared -> defaults ON>=%.5fg OFF<=%.5fg\n",
                    millis(), (float)vibOnThrG, (float)vibOffThrG);
    } else if (c == 's' || c == 'S') {
      printStats();
    } else if (c == 'h' || c == 'H') {
      Serial.println("Node B keys: [v] toggle vib print | [1] record 30s comp ON | [0] record 30s comp OFF | [x] clear saved calibration | [s] stats | [h] help");
    }
  }
}

// -----------------------------------------------------------------------------
// Arduino Setup & Loop
// -----------------------------------------------------------------------------
void setup() {
  Serial.begin(SERIAL_BAUD);
  delay(300);

  pinMode(PIN_LED, OUTPUT);
  pinMode(PIN_REED, INPUT_PULLUP);

  Serial.println();
  Serial.println("====================================================");
  Serial.println("  Smart Fridge Guard — Node B (Vibration / Reed ISR)");
  Serial.println("====================================================");

  WiFi.mode(WIFI_STA);
  WiFi.disconnect(false, true);
  delay(100);
  Serial.printf("[B  %lu] Own MAC: %s\n", millis(), WiFi.macAddress().c_str());

  // Init I2C & MPU6050
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, I2C_CLOCK_HZ);
  Wire.setTimeOut(I2C_TIMEOUT_MS);
  delay(100); // Let the sensor power settle before the first probe.
  loadVibThresholds();
  mpuAvailable = initializeMpu();
  lastMpuInitMs = millis();

  // Initial door state from reed switch
  doorOpen = (digitalRead(PIN_REED) == HIGH) ? 1 : 0;
  if (doorOpen) {
    doorOpenedAtMs = millis();
  }
  digitalWrite(PIN_LED, doorOpen ? HIGH : LOW);
  Serial.printf("[B  %lu] Initial door state: %s\n", millis(), doorOpen ? "OPEN" : "CLOSED");

  // Create RTOS objects
  stateMutex = xSemaphoreCreateMutex();
  txQueue    = xQueueCreate(8, sizeof(TxItem));
  ackQueue   = xQueueCreate(8, sizeof(AckItem));

  // Channel discovery & ESP-NOW init
  uint8_t ch = discoverGatewayChannel();
  if (esp_now_init() != ESP_OK) {
    Serial.println("[B] FATAL: esp_now_init failed, restarting in 3s...");
    delay(3000);
    ESP.restart();
  }
  esp_now_register_recv_cb(onEspNowRecv);
  esp_now_register_send_cb(onEspNowSent);
  configureEspNowChannelAndPeer(ch);

  lastAckRxMs = millis();

  // Start FreeRTOS tasks BEFORE attaching ISR so doorTaskHandle is valid
  xTaskCreate(doorTask, "doorTask", DOOR_TASK_STACK, nullptr, DOOR_TASK_PRIO, &doorTaskHandle);
  xTaskCreate(vibTask,  "vibTask",  VIB_TASK_STACK,  nullptr, VIB_TASK_PRIO,  &vibTaskHandle);
  xTaskCreate(txTask,   "txTask",   TX_TASK_STACK,   nullptr, TX_TASK_PRIO,   &txTaskHandle);

  attachInterrupt(digitalPinToInterrupt(PIN_REED), onReedIsr, CHANGE);
  Serial.println("Keys: [v] vib cal | [1] 30s comp ON | [0] 30s comp OFF | [s] stats | [h] help");
}

void loop() {
  static uint32_t lastStatsMs = 0;

  handleSerialCli();

  uint32_t now = millis();
  if (now - lastStatsMs >= STATS_INTERVAL_MS) {
    lastStatsMs = now;
    printStats();
  }

  vTaskDelay(pdMS_TO_TICKS(50));
}
