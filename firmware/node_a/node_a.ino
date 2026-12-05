/**
 * Smart Fridge Guard — Node A Firmware
 * Hardware: ESP32 + 2x DS18B20 (GPIO4) + LDR (GPIO34/ADC1) + 5V Fan via NPN (GPIO25)
 * Protocol: ESP-NOW with app-level ACK/retry (see espnow_protocol.h / 01_CONTRACT.md)
 */

#include <Arduino.h>
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <math.h>

#include "config.h"
#include "espnow_protocol.h"

// -----------------------------------------------------------------------------
// Power-budget tunables (fan and radio share the USB 5V supply)
// -----------------------------------------------------------------------------
#ifndef WIFI_TX_POWER
#define WIFI_TX_POWER WIFI_POWER_11dBm // Default is ~20 dBm; short-range ESP-NOW needs far less
#endif
#ifndef FAN_PWM_FREQ_HZ
#define FAN_PWM_FREQ_HZ 25000UL // Above audible range
#endif
#ifndef FAN_PWM_RES_BITS
#define FAN_PWM_RES_BITS 8
#endif
#ifndef FAN_SOFTSTART_MS
#define FAN_SOFTSTART_MS 600UL // Ramp time from start duty to 100%
#endif
#ifndef FAN_SOFTSTART_MIN_DUTY
#define FAN_SOFTSTART_MIN_DUTY 90 // Start duty (of 255); low enough to limit inrush, high enough to spin
#endif
#ifndef RESCAN_BACKOFF_MAX_MS
#define RESCAN_BACKOFF_MAX_MS 60000UL // Channel rescan interval doubles up to this cap
#endif
#ifndef RESCAN_FAN_GUARD_MS
#define RESCAN_FAN_GUARD_MS 1500UL // No scan while the fan is starting up
#endif
#ifndef SCAN_PASSIVE_MS_PER_CH
#define SCAN_PASSIVE_MS_PER_CH 120UL // Passive dwell per channel (beacon interval is ~102 ms)
#endif

// -----------------------------------------------------------------------------
// Globals & Hardware Instances
// -----------------------------------------------------------------------------
static const uint8_t kGatewayMac[6] = GATEWAY_MAC;
static const uint8_t kZeroAddr[8] = {0, 0, 0, 0, 0, 0, 0, 0};
static const uint32_t kRetryBackoffs[MAX_TX_RETRIES] = {
    RETRY_BACKOFF_1_MS, RETRY_BACKOFF_2_MS, RETRY_BACKOFF_3_MS};

OneWire oneWire(PIN_ONEWIRE);
DallasTemperature sensors(&oneWire);

static DeviceAddress addrAir = DS_ADDR_AIR;
static DeviceAddress addrFood = DS_ADDR_FOOD;
static bool hasAirAddr = false;
static bool hasFoodAddr = false;

// Thread-safe RX queue between ESP-NOW Wi-Fi callback and loop()
typedef struct
{
  uint8_t mac[6];
  uint8_t data[64];
  int len;
} RxFrame;

static QueueHandle_t rxQueue = nullptr;

// -----------------------------------------------------------------------------
// Application State
// -----------------------------------------------------------------------------
static uint8_t currentChannel = DEFAULT_WIFI_CHANNEL;
static uint16_t txSeq = 0;
static uint32_t lastSendMs = 0;
static uint32_t lastAckRxMs = 0;
static uint32_t lastRescanMs = 0;
static uint32_t rescanIntervalMs = CHANNEL_RESCAN_TIMEOUT_MS; // doubles on each failed rescan
static uint32_t lastStatsMs = 0;

// Temperature state (non-blocking DS18B20)
static float tAirC = NAN;
static float tFoodC = NAN;
static bool tempConverting = false;
static uint32_t tempReqMs = 0;
static uint32_t lastTempCycleMs = 0;
static bool airWarnedMissing = false;
static bool foodWarnedMissing = false;

// LDR state
static uint16_t ldrRaw = 0;
static uint16_t ldrNorm = 0;
static uint8_t lightOn = 0;
static uint32_t lastLdrSampleMs = 0;
static bool calibrateMode = false;
static uint32_t lastCalPrintMs = 0;

// Fan actuator state
static bool fanOn = false;
static uint32_t fanTurnedOnMs = 0;
static uint32_t fanAutoOffMs = 0; // 0 means only hard failsafe applies
static bool fanRamping = false;   // soft-start in progress
static uint32_t fanRampStartMs = 0;
static const uint32_t kFanDutyMax = (1UL << FAN_PWM_RES_BITS) - 1UL;

// De-duplication for incoming FanCmd
static bool hasLastFanCmd = false;
static uint8_t lastFanCmdNode = 0;
static uint8_t lastFanCmdType = 0;
static uint16_t lastFanCmdSeq = 0;

// Metrics counters
static uint32_t txOkCount = 0;
static uint32_t txFailCount = 0;
static uint32_t retryCount = 0;
static uint32_t macTxOkCount = 0;
static uint32_t macTxFailCount = 0;

// Non-blocking ACK / Retry state machine
typedef struct
{
  bool active;
  bool waitingAck;
  bool waitingBackoff;
  NodeAData pkt;
  uint8_t attempt; // 0 = initial send, 1..MAX_TX_RETRIES = retries
  uint32_t firstTxMs;
  uint32_t lastTxMs;
  uint32_t nextActionMs;
} PendingTx;

static PendingTx pendingTx = {};

// -----------------------------------------------------------------------------
// Formatting Helpers (no String concatenation in hot paths)
// -----------------------------------------------------------------------------
static void formatMac(const uint8_t *mac, char *out, size_t outSize)
{
  snprintf(out, outSize, "%02X:%02X:%02X:%02X:%02X:%02X",
           mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

static void formatAddr(const DeviceAddress addr, char *out, size_t outSize)
{
  snprintf(out, outSize, "%02X%02X%02X%02X%02X%02X%02X%02X",
           addr[0], addr[1], addr[2], addr[3], addr[4], addr[5], addr[6], addr[7]);
}

static void formatFloatOrNan(float v, char *out, size_t outSize)
{
  if (isnan(v))
  {
    snprintf(out, outSize, "NAN");
  }
  else
  {
    snprintf(out, outSize, "%.2f", v);
  }
}

// -----------------------------------------------------------------------------
// ESP-NOW Callbacks (keep minimal; run in Wi-Fi driver context)
// -----------------------------------------------------------------------------
void onEspNowRecv(const esp_now_recv_info_t *info, const uint8_t *data, int len)
{
  if (!info || !data || len <= 0 || len > (int)sizeof(((RxFrame *)0)->data))
  {
    return;
  }
  if (rxQueue == nullptr)
  {
    return;
  }
  RxFrame frame;
  memcpy(frame.mac, info->src_addr, 6);
  memcpy(frame.data, data, (size_t)len);
  frame.len = len;
  xQueueSend(rxQueue, &frame, 0);
}

#if ESP_ARDUINO_VERSION >= ESP_ARDUINO_VERSION_VAL(3, 3, 0)
void onEspNowSent(const wifi_tx_info_t *tx_info, esp_now_send_status_t status)
{
  (void)tx_info;
  if (status == ESP_NOW_SEND_SUCCESS)
  {
    macTxOkCount++;
  }
  else
  {
    macTxFailCount++;
  }
}
#else
void onEspNowSent(const uint8_t *mac_addr, esp_now_send_status_t status)
{
  (void)mac_addr;
  if (status == ESP_NOW_SEND_SUCCESS)
  {
    macTxOkCount++;
  }
  else
  {
    macTxFailCount++;
  }
}
#endif

// -----------------------------------------------------------------------------
// Channel Discovery & Peer Setup
// -----------------------------------------------------------------------------
static uint8_t discoverGatewayChannel()
{
  uint32_t t0 = millis();
  Serial.printf("[A  %lu] Scanning Wi-Fi for SSID \"%s\"...\n", t0, WIFI_SSID);

  // Passive scan: listen for beacons only, so the radio does not transmit during the scan.
  int n = WiFi.scanNetworks(false, true, true, SCAN_PASSIVE_MS_PER_CH);
  uint8_t foundCh = 0;
  int32_t bestRssi = -999;

  for (int i = 0; i < n; i++)
  {
    if (WiFi.SSID(i) == WIFI_SSID)
    {
      int32_t rssi = WiFi.RSSI(i);
      if (rssi > bestRssi)
      {
        bestRssi = rssi;
        foundCh = (uint8_t)WiFi.channel(i);
      }
    }
  }
  WiFi.scanDelete();

  if (foundCh > 0)
  {
    Serial.printf("[A  %lu] Found \"%s\" on channel %u (RSSI %ld dBm)\n",
                  millis(), WIFI_SSID, foundCh, (long)bestRssi);
    return foundCh;
  }

  Serial.printf("[A  %lu] WARN: SSID \"%s\" not found, using channel %u\n",
                millis(), WIFI_SSID, currentChannel);
  return currentChannel;
}

static bool configureEspNowChannelAndPeer(uint8_t ch)
{
  currentChannel = ch;
  esp_err_t chErr = esp_wifi_set_channel(ch, WIFI_SECOND_CHAN_NONE);
  if (chErr != ESP_OK)
  {
    Serial.printf("[A  %lu] ERR: esp_wifi_set_channel(%u) failed (%d)\n",
                  millis(), ch, (int)chErr);
  }

  if (esp_now_is_peer_exist(kGatewayMac))
  {
    esp_now_del_peer(kGatewayMac);
  }

  esp_now_peer_info_t peer = {};
  memcpy(peer.peer_addr, kGatewayMac, 6);
  peer.channel = ch;
  peer.encrypt = false;

  esp_err_t peerErr = esp_now_add_peer(&peer);
  if (peerErr != ESP_OK)
  {
    Serial.printf("[A  %lu] ERR: esp_now_add_peer failed (%d)\n", millis(), (int)peerErr);
    return false;
  }

  char macStr[18];
  formatMac(kGatewayMac, macStr, sizeof(macStr));
  Serial.printf("[A  %lu] ESP-NOW ready: channel=%u gateway=%s\n", millis(), ch, macStr);
  return true;
}

// -----------------------------------------------------------------------------
// DS18B20 Setup & Non-Blocking Polling
// -----------------------------------------------------------------------------
static void initDS18B20()
{
  sensors.begin();
  sensors.setResolution(12);
  sensors.setWaitForConversion(true); // One blocking conversion at boot for inventory print
  sensors.requestTemperatures();
  sensors.setWaitForConversion(false); // Non-blocking from now on

  int count = sensors.getDeviceCount();
  Serial.printf("[A  %lu] DS18B20 found %d device(s) on GPIO%d:\n", millis(), count, PIN_ONEWIRE);

  for (int i = 0; i < count; i++)
  {
    DeviceAddress addr;
    if (sensors.getAddress(addr, i))
    {
      float tempC = sensors.getTempC(addr);
      char addrStr[24];
      formatAddr(addr, addrStr, sizeof(addrStr));
      Serial.printf("  [%d] addr={0x%02X,0x%02X,0x%02X,0x%02X,0x%02X,0x%02X,0x%02X,0x%02X} (%s) temp=%.2f C\n",
                    i, addr[0], addr[1], addr[2], addr[3], addr[4], addr[5], addr[6], addr[7],
                    addrStr, tempC);
    }
  }

  bool airConfigured = (memcmp(addrAir, kZeroAddr, 8) != 0);
  bool foodConfigured = (memcmp(addrFood, kZeroAddr, 8) != 0);

  if (airConfigured)
  {
    hasAirAddr = true;
  }
  else if (count >= 1 && sensors.getAddress(addrAir, 0))
  {
    hasAirAddr = true;
  }

  if (foodConfigured)
  {
    hasFoodAddr = true;
  }
  else if (count >= 2 && sensors.getAddress(addrFood, 1))
  {
    hasFoodAddr = true;
  }

  if (!airConfigured || !foodConfigured)
  {
    Serial.println("  NOTE: config.h DS_ADDR_AIR/FOOD are zero -> fallback index 0=air, 1=food.");
    Serial.println("  HINT: Hold one probe in your hand; the one that warms up is that probe — copy its address into config.h.");
  }

  char aStr[24] = "NONE", fStr[24] = "NONE";
  if (hasAirAddr)
    formatAddr(addrAir, aStr, sizeof(aStr));
  if (hasFoodAddr)
    formatAddr(addrFood, fStr, sizeof(fStr));
  Serial.printf("[A  %lu] Assigned probes: air=%s food=%s\n", millis(), aStr, fStr);
}

static void updateTemperaturesNonBlocking()
{
  uint32_t now = millis();

  if (!tempConverting)
  {
    if (now - lastTempCycleMs >= TEMP_POLL_INTERVAL_MS)
    {
      lastTempCycleMs = now;
      sensors.requestTemperatures();
      tempReqMs = now;
      tempConverting = true;
    }
    return;
  }

  if (now - tempReqMs < DS18B20_CONV_TIME_MS)
  {
    return;
  }

  tempConverting = false;

  if (hasAirAddr)
  {
    float t = sensors.getTempC(addrAir);
    if (t <= -126.0f || t == DEVICE_DISCONNECTED_C)
    {
      tAirC = NAN;
      if (!airWarnedMissing)
      {
        airWarnedMissing = true;
        Serial.printf("[A  %lu] WARN: air DS18B20 disconnected (-127 -> NAN)\n", now);
      }
    }
    else
    {
      tAirC = t;
      airWarnedMissing = false;
    }
  }
  else
  {
    tAirC = NAN;
  }

  if (hasFoodAddr)
  {
    float t = sensors.getTempC(addrFood);
    if (t <= -126.0f || t == DEVICE_DISCONNECTED_C)
    {
      tFoodC = NAN;
      if (!foodWarnedMissing)
      {
        foodWarnedMissing = true;
        Serial.printf("[A  %lu] WARN: food DS18B20 disconnected (-127 -> NAN)\n", now);
      }
    }
    else
    {
      tFoodC = t;
      foodWarnedMissing = false;
    }
  }
  else
  {
    tFoodC = NAN;
  }

  if (isnan(tFoodC) && !isnan(tAirC))
  {
    tFoodC = tAirC; // food probe not installed -> mirror air temp
  }
}

// -----------------------------------------------------------------------------
// LDR Light Detection (Hysteresis)
// -----------------------------------------------------------------------------
static bool updateLdr()
{
  uint32_t now = millis();
  if (now - lastLdrSampleMs < LDR_SAMPLE_INTERVAL_MS)
  {
    return false;
  }
  lastLdrSampleMs = now;

  uint32_t sum = 0;
  for (int i = 0; i < LDR_SAMPLES; i++)
  {
    sum += (uint32_t)analogRead(PIN_LDR);
  }
  ldrRaw = (uint16_t)(sum / LDR_SAMPLES);
  ldrNorm = LDR_INVERT ? (uint16_t)(4095 - ldrRaw) : ldrRaw;

  uint8_t prevLight = lightOn;
  if (!lightOn && ldrNorm >= LDR_ON_THRESHOLD)
  {
    lightOn = 1;
  }
  else if (lightOn && ldrNorm <= LDR_OFF_THRESHOLD)
  {
    lightOn = 0;
  }

  if (calibrateMode && (now - lastCalPrintMs >= CAL_PRINT_INTERVAL_MS))
  {
    lastCalPrintMs = now;
    Serial.printf("[A  %lu] CAL LDR raw=%u norm=%u light=%u (ON>=%u OFF<=%u)\n",
                  now, ldrRaw, ldrNorm, lightOn, LDR_ON_THRESHOLD, LDR_OFF_THRESHOLD);
  }

  if (lightOn != prevLight)
  {
    Serial.printf("[A  %lu] LIGHT %s (raw=%u norm=%u)\n",
                  now, lightOn ? "ON" : "OFF", ldrRaw, ldrNorm);
    return true;
  }
  return false;
}

// -----------------------------------------------------------------------------
// Fan Actuator Control & Failsafe
// -----------------------------------------------------------------------------
static void applyFanPin(bool on)
{
  bool wasOn = fanOn;
  fanOn = on;
  if (on)
  {
    if (!wasOn)
    {
      // Soft-start: begin at a reduced duty and ramp up, to limit motor inrush current.
      fanRamping = true;
      fanRampStartMs = millis();
      ledcWrite(PIN_FAN, FAN_SOFTSTART_MIN_DUTY);
    }
  }
  else
  {
    fanRamping = false;
    ledcWrite(PIN_FAN, 0);
  }
  digitalWrite(PIN_LED, on ? HIGH : LOW);
}

// Advance the soft-start ramp; call every loop().
static void updateFanRamp()
{
  if (!fanRamping)
  {
    return;
  }
  uint32_t elapsed = millis() - fanRampStartMs;
  if (elapsed >= FAN_SOFTSTART_MS)
  {
    ledcWrite(PIN_FAN, kFanDutyMax); // 100% duty = steady DC
    fanRamping = false;
    return;
  }
  uint32_t span = kFanDutyMax - FAN_SOFTSTART_MIN_DUTY;
  uint32_t duty = FAN_SOFTSTART_MIN_DUTY + (span * elapsed) / FAN_SOFTSTART_MS;
  ledcWrite(PIN_FAN, duty);
}

static bool setFan(bool on, uint16_t durationS, uint8_t reason)
{
  bool prev = fanOn;
  uint32_t now = millis();

  if (on)
  {
    applyFanPin(true);
    fanTurnedOnMs = now;
    uint32_t maxMs = FAN_MAX_ON_S * 1000UL;
    if (durationS > 0)
    {
      uint32_t reqMs = (uint32_t)durationS * 1000UL;
      fanAutoOffMs = (reqMs < maxMs) ? reqMs : maxMs;
    }
    else
    {
      fanAutoOffMs = maxMs; // Hard failsafe even if duration_s == 0
    }
    Serial.printf("[A  %lu] FAN ON (dur=%us, effective_max=%lus, reason=%u)\n",
                  now, durationS, (unsigned long)(fanAutoOffMs / 1000UL), reason);
  }
  else
  {
    applyFanPin(false);
    fanAutoOffMs = 0;
    Serial.printf("[A  %lu] FAN OFF (reason=%u)\n", now, reason);
  }

  return (prev != fanOn);
}

static bool updateFanSafety()
{
  if (!fanOn)
  {
    return false;
  }
  uint32_t now = millis();
  uint32_t limitMs = (fanAutoOffMs > 0) ? fanAutoOffMs : (FAN_MAX_ON_S * 1000UL);
  if (now - fanTurnedOnMs >= limitMs)
  {
    Serial.printf("[A  %lu] FAN auto-off safety timeout (%lus)\n",
                  now, (unsigned long)(limitMs / 1000UL));
    applyFanPin(false);
    fanAutoOffMs = 0;
    return true;
  }
  return false;
}

// -----------------------------------------------------------------------------
// ESP-NOW TX & ACK/Retry State Machine
// -----------------------------------------------------------------------------
static void sendAckToGateway(uint8_t ackedType, uint16_t ackedSeq)
{
  AckMsg ack = {};
  ack.h.ver = PROTO_VER;
  ack.h.type = MSG_ACK;
  ack.h.node = NODE_A;
  ack.h.flags = 0;
  ack.h.seq = ++txSeq;
  ack.h.ms = millis();
  ack.acked_type = ackedType;
  ack.acked_seq = ackedSeq;

  esp_now_send(kGatewayMac, (const uint8_t *)&ack, sizeof(ack));
}

static void startNodeADataTx(const char *triggerReason)
{
  uint32_t now = millis();
  NodeAData pkt = {};
  pkt.h.ver = PROTO_VER;
  pkt.h.type = MSG_NODE_A_DATA;
  pkt.h.node = NODE_A;
  pkt.h.flags = 0;
  pkt.h.seq = ++txSeq;
  pkt.h.ms = now;
  pkt.t_air_c = tAirC;
  pkt.t_food_c = tFoodC;
  pkt.ldr_raw = ldrRaw;
  pkt.light_on = lightOn;
  pkt.fan_on = fanOn ? 1 : 0;

  pendingTx.active = true;
  pendingTx.waitingAck = true;
  pendingTx.waitingBackoff = false;
  pendingTx.pkt = pkt;
  pendingTx.attempt = 0;
  pendingTx.firstTxMs = now;
  pendingTx.lastTxMs = now;
  pendingTx.nextActionMs = now + ACK_TIMEOUT_MS;

  esp_err_t err = esp_now_send(kGatewayMac, (const uint8_t *)&pendingTx.pkt, sizeof(pendingTx.pkt));

  char airStr[12], foodStr[12];
  formatFloatOrNan(tAirC, airStr, sizeof(airStr));
  formatFloatOrNan(tFoodC, foodStr, sizeof(foodStr));
  Serial.printf("[A  %lu] TX NODE_A_DATA seq=%u t_air=%s t_food=%s ldr=%u light=%u fan=%u (%s)%s\n",
                now, pkt.h.seq, airStr, foodStr, ldrRaw, lightOn, pkt.fan_on,
                triggerReason, (err == ESP_OK) ? "" : " [send_err]");
}

static void updateTxRetryStateMachine()
{
  if (!pendingTx.active)
  {
    return;
  }
  uint32_t now = millis();

  if (pendingTx.waitingAck && (int32_t)(now - pendingTx.nextActionMs) >= 0)
  {
    pendingTx.waitingAck = false;

    if (pendingTx.attempt >= MAX_TX_RETRIES)
    {
      txFailCount++;
      Serial.printf("[A  %lu] FAIL seq=%u after %u retries (no ACK)\n",
                    now, pendingTx.pkt.h.seq, pendingTx.attempt);
      pendingTx.active = false;
      return;
    }

    uint32_t backoffMs = kRetryBackoffs[pendingTx.attempt];
    pendingTx.waitingBackoff = true;
    pendingTx.nextActionMs = now + backoffMs;
#if DEBUG_VERBOSE
    Serial.printf("[A  %lu] Schedule retry #%u seq=%u in %lu ms\n",
                  now, pendingTx.attempt + 1, pendingTx.pkt.h.seq, (unsigned long)backoffMs);
#endif
  }

  if (pendingTx.waitingBackoff && (int32_t)(now - pendingTx.nextActionMs) >= 0)
  {
    pendingTx.waitingBackoff = false;
    pendingTx.attempt++;
    retryCount++;
    pendingTx.pkt.h.flags |= 0x01; // bit0 = is_retry
    pendingTx.lastTxMs = now;
    pendingTx.waitingAck = true;
    pendingTx.nextActionMs = now + ACK_TIMEOUT_MS;

    esp_now_send(kGatewayMac, (const uint8_t *)&pendingTx.pkt, sizeof(pendingTx.pkt));
    Serial.printf("[A  %lu] RETRY #%u seq=%u\n", now, pendingTx.attempt, pendingTx.pkt.h.seq);
  }
}

static bool processRxQueue()
{
  bool fanChanged = false;
  RxFrame frame;

  while (xQueueReceive(rxQueue, &frame, 0) == pdTRUE)
  {
    uint32_t now = millis();

    if (memcmp(frame.mac, kGatewayMac, 6) != 0)
    {
      char macStr[18];
      formatMac(frame.mac, macStr, sizeof(macStr));
      Serial.printf("[A  %lu] DROP packet from unknown MAC %s\n", now, macStr);
      continue;
    }

    if (frame.len < (int)sizeof(MsgHeader))
    {
      Serial.printf("[A  %lu] DROP short packet len=%d\n", now, frame.len);
      continue;
    }

    const MsgHeader *h = (const MsgHeader *)frame.data;
    if (h->ver != PROTO_VER)
    {
      Serial.printf("[A  %lu] DROP bad proto ver=%u\n", now, h->ver);
      continue;
    }

    if (h->type == MSG_ACK)
    {
      if (frame.len != (int)sizeof(AckMsg))
      {
        Serial.printf("[A  %lu] DROP bad ACK len=%d\n", now, frame.len);
        continue;
      }
      const AckMsg *ack = (const AckMsg *)frame.data;
      lastAckRxMs = now;
      rescanIntervalMs = CHANNEL_RESCAN_TIMEOUT_MS;

      if (pendingTx.active &&
          ack->acked_type == pendingTx.pkt.h.type &&
          ack->acked_seq == pendingTx.pkt.h.seq)
      {
        uint32_t rttMs = now - pendingTx.lastTxMs;
        txOkCount++;
        Serial.printf("[A  %lu] ACK seq=%u (%lu ms)\n", now, ack->acked_seq, (unsigned long)rttMs);
        pendingTx.active = false;
      }
    }
    else if (h->type == MSG_FAN_CMD)
    {
      if (frame.len != (int)sizeof(FanCmd))
      {
        Serial.printf("[A  %lu] DROP bad FAN_CMD len=%d\n", now, frame.len);
        continue;
      }
      const FanCmd *cmd = (const FanCmd *)frame.data;
      lastAckRxMs = now;
      rescanIntervalMs = CHANNEL_RESCAN_TIMEOUT_MS;

      // Always send app-level ACK (even for duplicates)
      sendAckToGateway(MSG_FAN_CMD, cmd->h.seq);

      bool isDup = hasLastFanCmd &&
                   (lastFanCmdNode == cmd->h.node) &&
                   (lastFanCmdType == cmd->h.type) &&
                   (lastFanCmdSeq == cmd->h.seq);
      if (isDup)
      {
        Serial.printf("[A  %lu] RX DUP FAN_CMD seq=%u -> ACK\n", now, cmd->h.seq);
        continue;
      }

      hasLastFanCmd = true;
      lastFanCmdNode = cmd->h.node;
      lastFanCmdType = cmd->h.type;
      lastFanCmdSeq = cmd->h.seq;

      Serial.printf("[A  %lu] RX FAN_CMD seq=%u fan=%u dur=%us reason=%u -> ACK\n",
                    now, cmd->h.seq, cmd->fan_on, cmd->duration_s, cmd->reason);
      if (setFan(cmd->fan_on != 0, cmd->duration_s, cmd->reason))
      {
        fanChanged = true;
      }
    }
    else
    {
      Serial.printf("[A  %lu] DROP unknown msg type=%u len=%d\n", now, h->type, frame.len);
    }
  }
  return fanChanged;
}

// -----------------------------------------------------------------------------
// Stats & Serial CLI
// -----------------------------------------------------------------------------
static void printStats()
{
  uint32_t now = millis();
  Serial.printf("[A  %lu] STATS tx_ok=%lu tx_fail=%lu retries=%lu mac_ok=%lu mac_fail=%lu ch=%u\n",
                now, (unsigned long)txOkCount, (unsigned long)txFailCount,
                (unsigned long)retryCount, (unsigned long)macTxOkCount,
                (unsigned long)macTxFailCount, currentChannel);
}

static bool handleSerialCli()
{
  bool fanChanged = false;
  while (Serial.available() > 0)
  {
    int c = Serial.read();
    if (c == 'c' || c == 'C')
    {
      calibrateMode = !calibrateMode;
      Serial.printf("[A  %lu] LDR CALIBRATE mode %s\n", millis(), calibrateMode ? "ON" : "OFF");
    }
    else if (c == 'f' || c == 'F')
    {
      bool next = !fanOn;
      if (setFan(next, next ? FAN_LOCAL_TEST_S : 0, 0))
      {
        fanChanged = true;
      }
    }
    else if (c == 's' || c == 'S')
    {
      printStats();
    }
    else if (c == 'h' || c == 'H')
    {
      Serial.println("Node A keys: [c] LDR calibrate | [f] toggle fan | [s] stats | [h] help");
    }
  }
  return fanChanged;
}

// -----------------------------------------------------------------------------
// Arduino Setup & Loop
// -----------------------------------------------------------------------------
void setup()
{
  Serial.begin(SERIAL_BAUD);
  delay(300);

  pinMode(PIN_LED, OUTPUT);
  if (!ledcAttach(PIN_FAN, FAN_PWM_FREQ_HZ, FAN_PWM_RES_BITS))
  {
    Serial.println("[A] ERR: ledcAttach(PIN_FAN) failed");
  }
  applyFanPin(false);

  analogReadResolution(12);
  pinMode(PIN_LDR, INPUT);

  Serial.println();
  Serial.println("====================================================");
  Serial.println("  Smart Fridge Guard — Node A (Temp / LDR / Fan)");
  Serial.println("====================================================");

  WiFi.mode(WIFI_STA);
  WiFi.disconnect(false, true);
  delay(100);
  if (!WiFi.setTxPower(WIFI_TX_POWER))
  {
    Serial.println("[A] WARN: setTxPower failed (using default TX power)");
  }

  Serial.printf("[A  %lu] Own MAC: %s\n", millis(), WiFi.macAddress().c_str());

  initDS18B20();

  rxQueue = xQueueCreate(16, sizeof(RxFrame));
  if (rxQueue == nullptr)
  {
    Serial.println("[A] FATAL: Failed to create rxQueue");
  }

  uint8_t ch = discoverGatewayChannel();
  if (esp_now_init() != ESP_OK)
  {
    Serial.println("[A] FATAL: esp_now_init failed, restarting in 3s...");
    delay(3000);
    ESP.restart();
  }
  esp_now_register_recv_cb(onEspNowRecv);
  esp_now_register_send_cb(onEspNowSent);
  configureEspNowChannelAndPeer(ch);

  lastAckRxMs = millis();
  lastRescanMs = millis();
  lastStatsMs = millis();
  Serial.println("Keys: [c] LDR calibrate | [f] toggle fan | [s] stats | [h] help");
}

void loop()
{
  uint32_t now = millis();

  updateTemperaturesNonBlocking();
  bool lightChanged = updateLdr();
  bool rxFanChanged = processRxQueue();
  bool cliFanChanged = handleSerialCli();
  bool safetyFanChanged = updateFanSafety();
  updateFanRamp();

  updateTxRetryStateMachine();

  // Trigger immediate send on light_on or fan_on state transitions, or periodic 2s send
  if (lightChanged)
  {
    lastSendMs = now;
    startNodeADataTx("light_change");
  }
  else if (rxFanChanged || cliFanChanged || safetyFanChanged)
  {
    lastSendMs = now;
    startNodeADataTx("fan_change");
  }
  else if (!pendingTx.active && (now - lastSendMs >= NODE_A_SEND_INTERVAL_MS))
  {
    lastSendMs = now;
    startNodeADataTx("periodic");
  }

  // Channel rescan fallback if no ACK received for 10 s.
  // The interval doubles after each rescan (10 s -> 20 s -> 40 s -> 60 s cap) and resets on any ACK,
  // and a rescan never starts while the fan is starting up, so the two current peaks do not overlap.
  bool fanStarting = fanRamping || (fanOn && (now - fanTurnedOnMs < RESCAN_FAN_GUARD_MS));
  if (!fanStarting &&
      (now - lastAckRxMs >= CHANNEL_RESCAN_TIMEOUT_MS) &&
      (now - lastRescanMs >= rescanIntervalMs))
  {
    Serial.printf("[A  %lu] No ACK for %lu ms -> rescanning Wi-Fi channel (next in %lu s)\n",
                  now, (unsigned long)(now - lastAckRxMs),
                  (unsigned long)((rescanIntervalMs * 2UL > RESCAN_BACKOFF_MAX_MS ? RESCAN_BACKOFF_MAX_MS : rescanIntervalMs * 2UL) / 1000UL));
    uint8_t ch = discoverGatewayChannel();
    if (ch != currentChannel)
    {
      configureEspNowChannelAndPeer(ch);
    }
    lastRescanMs = millis(); // scan is blocking; time the next one from when it finished
    rescanIntervalMs *= 2UL;
    if (rescanIntervalMs > RESCAN_BACKOFF_MAX_MS)
    {
      rescanIntervalMs = RESCAN_BACKOFF_MAX_MS;
    }
  }

  // Periodic 30 s stats summary
  if (now - lastStatsMs >= STATS_INTERVAL_MS)
  {
    lastStatsMs = now;
    printStats();
  }

  delay(5); // Yield cleanly to Wi-Fi/FreeRTOS idle task
}
