/**
 * Smart Fridge Guard — Gateway Firmware
 * Hardware: ESP32 + DHT22 (GPIO4) + PIR HC-SR501 (GPIO27) + On-board LED (GPIO2)
 * Network : ESP-NOW (nodes) <-> MQTT over TLS (Blynk Cloud) + HTTPS (Discord) + OTA
 *
 * =============================================================================
 * FreeRTOS Task Architecture (E1 — for Report & Q&A)
 * =============================================================================
 * | Task         | Core | Prio | Stack | Period / Trigger         | Responsibility & Why |
 * |--------------|------|------|-------|--------------------------|----------------------|
 * | espnowRxTask | Any  |  4   | 4096  | Event-driven (rxQueue)   | Highest app priority. Wi-Fi callback only copies bytes+MAC+RSSI into rxQueue; this task validates proto/len, de-dups (node,type,seq), registers peer, sends MSG_ACK, updates per-node table, and queues DoorEvents. |
 * | logicTask    | Any  |  3   | 4096  | 500 ms periodic          | Evaluates alert rules (DOOR_LEFT_OPEN, TEMP_HIGH, COMPRESSOR_STOPPED, NODE_OFFLINE), Phase 2 AI hook (-1), and sends MSG_FAN_CMD to Node A with ACK/retry. |
 * | sensorTask   | Any  |  2   | 3072  | 200 ms PIR / 2.5 s DHT22 | Reads local gateway sensors without blocking radio or MQTT tasks. |
 * | mqttTask     |  1   |  2   | 8192  | 20 ms loop / 3 s shadow  | Sole owner of PubSubClient (thread-safe). Pinned to Core 1 so TLS handshakes never starve Core 0 Wi-Fi/ESP-NOW interrupts. Handles Wi-Fi/MQTT backoff, NTP, shadow/events, cmd sub, and store-and-forward replay. |
 * | notifyTask   | Any  |  1   | 6144  | Event-driven (alertQueue)| Lowest priority. Performs blocking HTTPS POST to Discord with >=5 s rate limit and 3x retry; allocates WiFiClientSecure on demand to preserve heap. |
 * | loop()       |  1   |  1   | 8192  | 50 ms                    | Handles ArduinoOTA, Serial CLI ('s','r','f','t','m','h'), and 60 s heap/stack diagnostics. |
 * =============================================================================
 */

#include <Arduino.h>
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <esp_task_wdt.h>
#include <DHT.h>
#include <math.h>
#include <atomic>

#include "config.h"
#include "secrets_loader.h"
#include "espnow_protocol.h"
#include "gateway_types.h"

#if ENABLE_OTA
#include <ArduinoOTA.h>
#endif

// -----------------------------------------------------------------------------
// Global State & RTOS Handles
// -----------------------------------------------------------------------------
GatewayState      gState      = {};
SemaphoreHandle_t stateMutex  = nullptr;
SemaphoreHandle_t tlsMutex    = nullptr;
QueueHandle_t     rxQueue     = nullptr;
QueueHandle_t     eventQueue  = nullptr;
QueueHandle_t     alertQueue  = nullptr;
QueueHandle_t     fanReqQueue = nullptr;
QueueHandle_t     fanAckQueue = nullptr;

TaskHandle_t espnowRxTaskHandle = nullptr;
TaskHandle_t sensorTaskHandle   = nullptr;
TaskHandle_t logicTaskHandle    = nullptr;
TaskHandle_t mqttTaskHandle     = nullptr;
TaskHandle_t notifyTaskHandle   = nullptr;

static DHT dht(PIN_DHT22, DHT_TYPE);
static uint16_t gwTxSeq = 0;
static std::atomic<uint32_t> wifiDrops{0};
// Only the Wi-Fi event task touches the outage state.
static bool wifiWasConnected = false;
static bool wifiOutage = false;
static uint32_t wifiDisconnectedMs = 0;

uint32_t getWifiDrops() { return wifiDrops.load(); }
static const uint32_t kRetryBackoffs[MAX_TX_RETRIES] = {
  RETRY_BACKOFF_1_MS, RETRY_BACKOFF_2_MS, RETRY_BACKOFF_3_MS
};

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------
static void formatMac(const uint8_t *mac, char *out, size_t outSize) {
  snprintf(out, outSize, "%02X:%02X:%02X:%02X:%02X:%02X",
           mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

void enqueueTestAlert(const char *source) {
  DiscordAlertItem dItem = {};
  snprintf(dItem.code, sizeof(dItem.code), "TEST_ALERT");
  snprintf(dItem.message, sizeof(dItem.message),
           "\xE2\x9C\x85 [TEST_ALERT] Smart Fridge Guard webhook OK (triggered by %s)",
           source);
  xQueueSend(alertQueue, &dItem, 0);

  FridgeEventItem evItem = {};
  uint64_t ts = getEpochMs();
  snprintf(evItem.json, sizeof(evItem.json),
           "{\"ev\":\"alert\",\"code\":\"TEST_ALERT\",\"msg\":\"Test from %s\",\"ts\":%llu}",
           source, (unsigned long long)ts);
  xQueueSend(eventQueue, &evItem, 0);
  Serial.printf("[GW %lu] Enqueued TEST_ALERT from %s\n", millis(), source);
}

void resetAllStats() {
  if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
    for (int i = 0; i < MAX_NODES; i++) {
      bool wasSeen     = gState.nodes[i].seen;
      bool peerAdded   = gState.nodes[i].peerAdded;
      uint8_t mac[6];
      memcpy(mac, gState.nodes[i].mac, 6);
      memset(&gState.nodes[i], 0, sizeof(NodeStats));
      gState.nodes[i].seen      = wasSeen;
      gState.nodes[i].peerAdded = peerAdded;
      memcpy(gState.nodes[i].mac, mac, 6);
    }
    xSemaphoreGive(stateMutex);
  }
  Serial.printf("[GW %lu] Per-node metrics reset\n", millis());
}

static void printStatsTable() {
  GatewayState snap;
  if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(50)) != pdTRUE) {
    return;
  }
  snap = gState;
  xSemaphoreGive(stateMutex);

  uint32_t now = millis();
  Serial.println("---------------- Gateway Stats ----------------");
  Serial.printf("Uptime: %lu s | Wi-Fi: %s (ch=%d rssi=%d) | Buf: %u | Heap: %lu B\n",
                (unsigned long)(now / 1000UL),
                (WiFi.status() == WL_CONNECTED) ? "OK" : "DOWN",
                (int)WiFi.channel(), (int)WiFi.RSSI(), snap.sfBuffered,
                (unsigned long)ESP.getFreeHeap());
  Serial.printf("Sensors: t_air=%.2f t_food=%.2f light=%u door=%u comp=%u fan=%u room=%.1fC/%.0f%% pir=%u\n",
                snap.tAirC, snap.tFoodC, snap.lightOn, snap.doorOpen,
                snap.compOn, snap.fanOn, snap.roomT, snap.roomH, snap.pir);
  Serial.printf("AI/Fan : mode=%s pred_recovery_s=%.1f\n",
                fanControlModeName(snap.fanCtrlMode), snap.predRecoveryS);
  Serial.println("Node | Seen | Age(s) | LastSeq | Unique | Dup | Bad | Missed | PDR(%) | RSSI");
  for (int id = NODE_A; id <= NODE_B; id++) {
    const NodeStats &ns = snap.nodes[id];
    uint32_t ageS = ns.seen ? ((now - ns.lastRxMs) / 1000UL) : 9999UL;
    Serial.printf("  %c  |  %s   | %6lu | %7u | %6lu | %3lu | %3lu | %6lu | %5.1f  | %4d\n",
                  (id == NODE_A) ? 'A' : 'B',
                  ns.seen ? "Y" : "N",
                  (unsigned long)ageS,
                  ns.lastSeq,
                  (unsigned long)ns.uniqueRx,
                  (unsigned long)ns.dupRx,
                  (unsigned long)ns.badRx,
                  (unsigned long)computeNodeMissed(ns),
                  computeNodePdr(ns),
                  ns.rssi);
  }
  Serial.println("-----------------------------------------------");
}

// -----------------------------------------------------------------------------
// ESP-NOW Callbacks (minimal copy only)
// -----------------------------------------------------------------------------
void onEspNowRecv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  if (!info || !data || len <= 0 || len > (int)sizeof(((EspNowRxFrame *)0)->data)) {
    return;
  }
  if (rxQueue == nullptr) {
    return;
  }
  EspNowRxFrame frame = {};
  memcpy(frame.mac, info->src_addr, 6);
  frame.rssi = info->rx_ctrl ? (int8_t)info->rx_ctrl->rssi : 0;
  memcpy(frame.data, data, (size_t)len);
  frame.len  = len;
  frame.rxMs = (uint32_t)millis();
  xQueueSend(rxQueue, &frame, 0);
}

#if ESP_ARDUINO_VERSION >= ESP_ARDUINO_VERSION_VAL(3, 3, 0)
void onEspNowSent(const wifi_tx_info_t *tx_info, esp_now_send_status_t status) {
  (void)tx_info;
  (void)status;
}
#else
void onEspNowSent(const uint8_t *mac_addr, esp_now_send_status_t status) {
  (void)mac_addr;
  (void)status;
}
#endif

// -----------------------------------------------------------------------------
// Helper: Send MSG_ACK back to a node
// -----------------------------------------------------------------------------
static void sendAck(const uint8_t *destMac, uint8_t ackedType, uint16_t ackedSeq) {
  AckMsg ack = {};
  ack.h.ver      = PROTO_VER;
  ack.h.type     = MSG_ACK;
  ack.h.node     = NODE_GW;
  ack.h.flags    = 0;
  ack.h.seq      = ++gwTxSeq;
  ack.h.ms       = millis();
  ack.acked_type = ackedType;
  ack.acked_seq  = ackedSeq;
  esp_now_send(destMac, (const uint8_t *)&ack, sizeof(ack));
}

// -----------------------------------------------------------------------------
// Task 1: espnowRxTask (Priority 4)
// -----------------------------------------------------------------------------
static void espnowRxTask(void *pvParams) {
  (void)pvParams;
  esp_task_wdt_add(nullptr);
  EspNowRxFrame frame;

  for (;;) {
    esp_task_wdt_reset();
    if (xQueueReceive(rxQueue, &frame, pdMS_TO_TICKS(500)) != pdTRUE) {
      continue;
    }

    if (frame.len < (int)sizeof(MsgHeader)) {
      Serial.printf("[GW %lu] DROP short frame len=%d\n", frame.rxMs, frame.len);
      continue;
    }

    const MsgHeader *h = (const MsgHeader *)frame.data;
    if (h->ver != PROTO_VER || h->node == NODE_GW || h->node >= MAX_NODES) {
      Serial.printf("[GW %lu] DROP bad header ver=%u node=%u\n", frame.rxMs, h->ver, h->node);
      continue;
    }

    // Validate expected struct length per MsgType
    int expectedLen = -1;
    switch (h->type) {
      case MSG_NODE_A_DATA: expectedLen = sizeof(NodeAData); break;
      case MSG_NODE_B_DATA: expectedLen = sizeof(NodeBData); break;
      case MSG_DOOR_EVENT:  expectedLen = sizeof(DoorEvent); break;
      case MSG_ACK:         expectedLen = sizeof(AckMsg);    break;
      default:              expectedLen = -1;                break;
    }

    if (expectedLen < 0 || frame.len != expectedLen) {
      if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
        gState.nodes[h->node].badRx++;
        xSemaphoreGive(stateMutex);
      }
      Serial.printf("[GW %lu] DROP bad type=%u len=%d (expected %d) from node=%u\n",
                    frame.rxMs, h->type, frame.len, expectedLen, h->node);
      continue;
    }

    // Register node MAC as ESP-NOW peer dynamically on first packet
    if (!esp_now_is_peer_exist(frame.mac)) {
      esp_now_peer_info_t peer = {};
      memcpy(peer.peer_addr, frame.mac, 6);
      peer.channel = 0;  // 0 = current Wi-Fi channel
      peer.encrypt = false;
      esp_err_t err = esp_now_add_peer(&peer);
      char macStr[18];
      formatMac(frame.mac, macStr, sizeof(macStr));
      Serial.printf("[GW %lu] Peer added node=%u mac=%s (%s)\n",
                    frame.rxMs, h->node, macStr, (err == ESP_OK) ? "ok" : "err");
    }

    // Handle MSG_ACK from Node A (reply to MSG_FAN_CMD)
    if (h->type == MSG_ACK) {
      const AckMsg *ack = (const AckMsg *)frame.data;
      if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
        gState.nodes[h->node].seen      = true;
        gState.nodes[h->node].peerAdded = true;
        memcpy(gState.nodes[h->node].mac, frame.mac, 6);
        gState.nodes[h->node].rssi      = frame.rssi;
        gState.nodes[h->node].lastRxMs  = frame.rxMs;
        xSemaphoreGive(stateMutex);
      }
      if (ack->acked_type == MSG_FAN_CMD) {
        FanAckItem fAck = { ack->acked_seq, frame.rxMs };
        xQueueSend(fanAckQueue, &fAck, 0);
      }
      continue;
    }

    // Always send app-level ACK for non-ACK frames (even duplicates)
    sendAck(frame.mac, h->type, h->seq);

    bool isDuplicate = false;
    if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
      NodeStats &ns = gState.nodes[h->node];
      ns.seen      = true;
      ns.peerAdded = true;
      memcpy(ns.mac, frame.mac, 6);
      ns.rssi         = frame.rssi;
      ns.lastRxMs     = frame.rxMs;
      ns.lastSenderMs = h->ms;

      if (ns.hasTypeSeq[h->type] && ns.lastSeqByType[h->type] == h->seq) {
        isDuplicate = true;
        ns.dupRx++;
      } else {
        ns.hasTypeSeq[h->type]    = true;
        ns.lastSeqByType[h->type] = h->seq;
        ns.uniqueRx++;
        if (!ns.hasFirstSeq) {
          ns.hasFirstSeq = true;
          ns.firstSeq    = h->seq;
        }
        ns.lastSeq = h->seq;

        // Apply payload by MsgType into shared GatewayState
        if (h->type == MSG_NODE_A_DATA) {
          const NodeAData *p = (const NodeAData *)frame.data;
          gState.tAirC   = p->t_air_c;
          gState.tFoodC  = p->t_food_c;
          gState.ldrRaw  = p->ldr_raw;
          gState.lightOn = p->light_on;
          gState.fanOn   = p->fan_on;
        } else if (h->type == MSG_NODE_B_DATA) {
          const NodeBData *p = (const NodeBData *)frame.data;
          gState.vibRmsG    = p->vib_rms_g;
          gState.compOn     = p->comp_on;
          gState.doorOpen   = p->door_open;
          gState.doorOpenMs = p->door_open_ms;
          gState.doorEvents = p->door_events;
        } else if (h->type == MSG_DOOR_EVENT) {
          const DoorEvent *p = (const DoorEvent *)frame.data;
          gState.doorOpen           = p->door_open;
          gState.doorOpenMs         = p->door_open ? 0 : 0;
          gState.immediateShadowReq = true;
          if (!p->door_open) {
            gState.doorEdgeRxMs          = frame.rxMs;
            gState.lastDoorOpenDurMs     = p->last_open_duration_ms;
            gState.doorClosedPendingRule = true;
          }
        }
      }
      xSemaphoreGive(stateMutex);
    }

    if (isDuplicate) {
      Serial.printf("[GW %lu] RX DUP node=%u type=%u seq=%u -> ACK\n",
                    frame.rxMs, h->node, h->type, h->seq);
      continue;
    }

    // Contract §10 serial log format
    if (h->type == MSG_NODE_A_DATA) {
      const NodeAData *p = (const NodeAData *)frame.data;
      Serial.printf("[GW %lu] RX A seq=%u t_air=%.2f t_food=%.2f light=%u fan=%u rssi=%d -> ACK\n",
                    frame.rxMs, h->seq, p->t_air_c, p->t_food_c,
                    p->light_on, p->fan_on, frame.rssi);
    } else if (h->type == MSG_NODE_B_DATA) {
      const NodeBData *p = (const NodeBData *)frame.data;
      Serial.printf("[GW %lu] RX B seq=%u vib=%.4f comp=%u door=%u rssi=%d -> ACK\n",
                    frame.rxMs, h->seq, p->vib_rms_g, p->comp_on, p->door_open, frame.rssi);
    } else if (h->type == MSG_DOOR_EVENT) {
      const DoorEvent *p = (const DoorEvent *)frame.data;
      const char *evName = p->door_open ? "door_open" : "door_close";
      Serial.printf("[GW %lu] RX B DOOR_EVENT %s seq=%u rssi=%d -> ACK\n",
                    frame.rxMs, evName, h->seq, frame.rssi);
      digitalWrite(PIN_LED, p->door_open ? HIGH : LOW);

      FridgeEventItem evItem = {};
      uint64_t ts = getEpochMs();
      snprintf(evItem.json, sizeof(evItem.json),
               "{\"ev\":\"%s\",\"node\":\"B\",\"seq\":%u,\"dur_ms\":%lu,\"ts\":%llu}",
               evName, h->seq, (unsigned long)p->last_open_duration_ms,
               (unsigned long long)ts);
      xQueueSend(eventQueue, &evItem, 0);
    }
  }
}

// -----------------------------------------------------------------------------
// Task 2: sensorTask (Priority 2 — DHT22 every 2.5 s, PIR every 200 ms)
// -----------------------------------------------------------------------------
static void sensorTask(void *pvParams) {
  (void)pvParams;
  uint32_t lastDhtMs = 0;
  bool warnedDht = false;

  for (;;) {
    uint32_t now = millis();
    uint8_t pirVal = (digitalRead(PIN_PIR) == HIGH) ? 1 : 0;

    bool readDhtNow = (now - lastDhtMs >= DHT_INTERVAL_MS);
    float newT = NAN, newH = NAN;
    if (readDhtNow) {
      lastDhtMs = now;
      newT = dht.readTemperature();
      newH = dht.readHumidity();
      if ((isnan(newT) || isnan(newH)) && !warnedDht) {
        warnedDht = true;
        Serial.printf("[GW %lu] WARN: DHT22 read NaN (check GPIO%d + 10k pull-up)\n",
                      now, PIN_DHT22);
      } else if (!isnan(newT) && !isnan(newH)) {
        warnedDht = false;
      }
    }

    if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
      gState.pir = pirVal;
      if (readDhtNow) {
        gState.roomT = newT;
        gState.roomH = newH;
      }
      xSemaphoreGive(stateMutex);
    }

    vTaskDelay(pdMS_TO_TICKS(PIR_INTERVAL_MS));
  }
}

// -----------------------------------------------------------------------------
// Helper: Send MSG_FAN_CMD to Node A with ACK/Retry
// -----------------------------------------------------------------------------
static void sendFanCmdToNodeA(const FanCmdRequest &req) {
  uint8_t nodeAMac[6];
  bool hasNodeA = false;
  if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    if (gState.nodes[NODE_A].seen && gState.nodes[NODE_A].peerAdded) {
      memcpy(nodeAMac, gState.nodes[NODE_A].mac, 6);
      hasNodeA = true;
    }
    xSemaphoreGive(stateMutex);
  }

  if (!hasNodeA) {
    Serial.printf("[GW %lu] WARN: Cannot send FAN_CMD — Node A MAC not learned yet\n", millis());
    return;
  }

  // Power safety cap: one continuous fan run is at most FAN_MAX_RUN_S, then FAN_COOLDOWN_S off.
  // Only this task sends fan commands, so plain statics are safe here.
  static bool fanRunActive = false;
  static uint32_t fanRunStartMs = 0;
  static uint32_t fanRunEndMs = 0;      // when Node A will auto-off the current command
  static uint32_t fanCooldownEndMs = 0;
  static bool fanInCooldown = false;
  const uint32_t nowMs = millis();
  const uint32_t maxRunMs = (uint32_t)FAN_MAX_RUN_S * 1000UL;
  uint16_t durationS = req.durationS;

  if (fanRunActive && (int32_t)(nowMs - fanRunEndMs) >= 0) {
    fanRunActive = false; // previous command already auto-expired on Node A
  }

  if (req.fanOn) {
    if (fanInCooldown && (int32_t)(nowMs - fanCooldownEndMs) < 0) {
      Serial.printf("[GW %lu] FAN_CMD ON blocked: cooldown %lus left after %us max run\n",
                    nowMs, (unsigned long)((fanCooldownEndMs - nowMs) / 1000UL), FAN_MAX_RUN_S);
      return;
    }
    fanInCooldown = false;
    if (!fanRunActive) {
      fanRunActive = true;
      fanRunStartMs = nowMs;
    }
    uint32_t usedMs = nowMs - fanRunStartMs;
    uint32_t leftS = (usedMs >= maxRunMs) ? 0 : (maxRunMs - usedMs) / 1000UL;
    if (leftS == 0) {
      Serial.printf("[GW %lu] FAN_CMD ON blocked: fan already ran %us continuously -> OFF\n",
                    nowMs, FAN_MAX_RUN_S);
      fanRunActive = false;
      fanInCooldown = true;
      fanCooldownEndMs = nowMs + (uint32_t)FAN_COOLDOWN_S * 1000UL;
      FanCmdRequest off = req;
      off.fanOn = 0;
      off.durationS = 0;
      off.logDoorLatency = false;
      sendFanCmdToNodeA(off);
      return;
    }
    if (durationS == 0 || durationS > leftS) {
      Serial.printf("[GW %lu] FAN_CMD duration %us capped to %lus (max run %us)\n",
                    nowMs, req.durationS, (unsigned long)leftS, FAN_MAX_RUN_S);
      durationS = (uint16_t)leftS;
    }
    fanRunEndMs = nowMs + (uint32_t)durationS * 1000UL;
    if (fanRunEndMs - fanRunStartMs >= maxRunMs) {
      fanInCooldown = true; // this command runs to the cap; rest afterwards
      fanCooldownEndMs = fanRunEndMs + (uint32_t)FAN_COOLDOWN_S * 1000UL;
    }
  } else {
    if (fanRunActive) {
      fanInCooldown = false; // switched off before reaching the cap: no rest needed
    }
    fanRunActive = false;
  }

  // Drain stale fan ACKs
  FanAckItem stale;
  while (xQueueReceive(fanAckQueue, &stale, 0) == pdTRUE) {}

  FanCmd cmd = {};
  cmd.h.ver      = PROTO_VER;
  cmd.h.type     = MSG_FAN_CMD;
  cmd.h.node     = NODE_GW;
  cmd.h.flags    = 0;
  cmd.h.seq      = ++gwTxSeq;
  cmd.h.ms       = millis();
  cmd.fan_on     = req.fanOn;
  cmd.duration_s = durationS;
  cmd.reason     = req.reason;

  if (req.logDoorLatency) {
    Serial.printf("[GW %lu] LAT door_edge->fan_cmd=%lu ms\n",
                  millis(), (unsigned long)(millis() - req.triggerMs));
  }

  Serial.printf("[GW %lu] TX FAN_CMD seq=%u fan=%u dur=%us reason=%u\n",
                millis(), cmd.h.seq, cmd.fan_on, cmd.duration_s, cmd.reason);

  for (uint8_t attempt = 0; attempt <= MAX_TX_RETRIES; attempt++) {
    if (attempt > 0) {
      vTaskDelay(pdMS_TO_TICKS(kRetryBackoffs[attempt - 1]));
      cmd.h.flags |= 0x01;
      Serial.printf("[GW %lu] RETRY #%u FAN_CMD seq=%u\n", millis(), attempt, cmd.h.seq);
    }

    esp_now_send(nodeAMac, (const uint8_t *)&cmd, sizeof(cmd));

    TickType_t deadline = xTaskGetTickCount() + pdMS_TO_TICKS(ACK_TIMEOUT_MS);
    for (;;) {
      TickType_t nowTick = xTaskGetTickCount();
      if ((int32_t)(deadline - nowTick) <= 0) {
        break;
      }
      FanAckItem fAck;
      if (xQueueReceive(fanAckQueue, &fAck, deadline - nowTick) == pdTRUE) {
        if (fAck.ackedSeq == cmd.h.seq) {
          Serial.printf("[GW %lu] ACK FAN_CMD seq=%u\n", millis(), cmd.h.seq);
          return;
        }
      }
    }
  }
  Serial.printf("[GW %lu] FAIL FAN_CMD seq=%u (no ACK from Node A)\n", millis(), cmd.h.seq);
}

// -----------------------------------------------------------------------------
// Task 3: logicTask (Priority 3 — Rules every 500 ms + FanCmd TX)
// -----------------------------------------------------------------------------
static void logicTask(void *pvParams) {
  (void)pvParams;
  esp_task_wdt_add(nullptr);

  for (;;) {
    esp_task_wdt_reset();
    evaluateRulesAndFan(millis());

    FanCmdRequest req;
    while (xQueueReceive(fanReqQueue, &req, 0) == pdTRUE) {
      sendFanCmdToNodeA(req);
    }

    vTaskDelay(pdMS_TO_TICKS(LOGIC_INTERVAL_MS));
  }
}

// -----------------------------------------------------------------------------
// Watchdog, OTA, Diagnostics, Serial CLI
// -----------------------------------------------------------------------------
static void initWatchdog() {
  esp_task_wdt_config_t wdtCfg = {};
  wdtCfg.timeout_ms     = WDT_TIMEOUT_S * 1000;
  wdtCfg.idle_core_mask = 0;
  wdtCfg.trigger_panic  = true;

  // Arduino may already have initialized TWDT. Query first to avoid an error log.
  esp_err_t err = (esp_task_wdt_status(nullptr) == ESP_ERR_INVALID_STATE)
                    ? esp_task_wdt_init(&wdtCfg)
                    : esp_task_wdt_reconfigure(&wdtCfg);
  if (err != ESP_OK) {
    Serial.printf("[GW %lu] ERR: Task Watchdog setup failed: %s\n",
                  millis(), esp_err_to_name(err));
    return;
  }
  Serial.printf("[GW %lu] Task Watchdog armed (%d s)\n", millis(), WDT_TIMEOUT_S);
}

static void initOta() {
#if ENABLE_OTA
  ArduinoOTA.setHostname(OTA_HOSTNAME);
  ArduinoOTA.setPassword(OTA_PASSWORD);
  ArduinoOTA.onStart([]() {
    gState.otaInProgress = true;
    Serial.println("[GW] OTA Start — MQTT publishing paused");
  });
  ArduinoOTA.onEnd([]() {
    Serial.println("\n[GW] OTA End — rebooting");
  });
  ArduinoOTA.onProgress([](unsigned int progress, unsigned int total) {
    Serial.printf("[GW] OTA Progress: %u%%\r", (progress * 100U) / (total ? total : 1));
  });
  ArduinoOTA.onError([](ota_error_t error) {
    gState.otaInProgress = false;
    Serial.printf("[GW] OTA Error[%u]\n", error);
  });
  ArduinoOTA.begin();
  Serial.printf("[GW %lu] ArduinoOTA ready (hostname=%s)\n", millis(), OTA_HOSTNAME);
#endif
}

static void logHealthDiagnostics() {
  Serial.printf("[GW %lu] HEALTH free_heap=%lu min_heap=%lu stack_hwm(rx=%u logic=%u sensor=%u mqtt=%u notify=%u)\n",
                (unsigned long)millis(),
                (unsigned long)ESP.getFreeHeap(),
                (unsigned long)ESP.getMinFreeHeap(),
                espnowRxTaskHandle ? (unsigned)uxTaskGetStackHighWaterMark(espnowRxTaskHandle) : 0,
                logicTaskHandle    ? (unsigned)uxTaskGetStackHighWaterMark(logicTaskHandle)    : 0,
                sensorTaskHandle   ? (unsigned)uxTaskGetStackHighWaterMark(sensorTaskHandle)   : 0,
                mqttTaskHandle     ? (unsigned)uxTaskGetStackHighWaterMark(mqttTaskHandle)     : 0,
                notifyTaskHandle   ? (unsigned)uxTaskGetStackHighWaterMark(notifyTaskHandle)   : 0);
}

static void handleSerialCli() {
  while (Serial.available() > 0) {
    int c = Serial.read();
    if (c == 's' || c == 'S') {
      printStatsTable();
    } else if (c == 'r' || c == 'R') {
      resetAllStats();
    } else if (c == 'f' || c == 'F') {
      uint8_t nextFan = 1;
      if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
        nextFan = gState.fanOn ? 0 : 1;
        xSemaphoreGive(stateMutex);
      }
      FanCmdRequest req = { nextFan, FAN_CLI_DURATION_S, 0, millis(), false };
      xQueueSend(fanReqQueue, &req, 0);
      Serial.printf("[GW %lu] CLI toggle fan -> %u (%us)\n", millis(), nextFan, FAN_CLI_DURATION_S);
    } else if (c == 't' || c == 'T') {
      enqueueTestAlert("Serial CLI");
    } else if (c == 'a' || c == 'A') {
      uint8_t cur = getFanControlMode();
      uint8_t next = (cur == FAN_MODE_RULE) ? FAN_MODE_AI
                   : (cur == FAN_MODE_AI)   ? FAN_MODE_TRAIN
                                            : FAN_MODE_RULE;
      setFanControlMode(next);
    } else if (c == 'x' || c == 'X') {
      uint8_t cur = getFanControlMode();
      setFanControlMode(cur == FAN_MODE_TRAIN ? FAN_MODE_AI : FAN_MODE_TRAIN);
    } else if (c == 'm' || c == 'M') {
      printLastShadowJson();
    } else if (c == 'h' || c == 'H') {
      Serial.println("Gateway keys: [s] stats | [r] reset stats | [f] toggle fan | [a] cycle mode (RULE/AI/TRAIN) | [x] toggle TRAIN | [t] test Discord | [m] last shadow | [h] help");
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
  pinMode(PIN_PIR, INPUT);
  digitalWrite(PIN_LED, LOW);
  dht.begin();

  Serial.println();
  Serial.println("====================================================");
  Serial.println("  Smart Fridge Guard — Gateway (" FW_VERSION ")");
  Serial.println("====================================================");

#if USING_EXAMPLE_SECRETS
  Serial.println("[GW] !!! USING secrets.example.h — CREATE firmware/gateway/secrets.h BEFORE DEPLOYING !!!");
#endif

  // Initialize shared state
  gState.tAirC         = NAN;
  gState.tFoodC        = NAN;
  gState.vibRmsG       = NAN;
  gState.roomT         = NAN;
  gState.roomH         = NAN;
  gState.predRecoveryS = -1.0f;
  gState.fanCtrlMode   = FAN_CTRL_MODE_DEFAULT;

  stateMutex  = xSemaphoreCreateMutex();
  tlsMutex    = xSemaphoreCreateMutex();
  rxQueue     = xQueueCreate(24, sizeof(EspNowRxFrame));
  eventQueue  = xQueueCreate(16, sizeof(FridgeEventItem));
  alertQueue  = xQueueCreate(8,  sizeof(DiscordAlertItem));
  fanReqQueue = xQueueCreate(8,  sizeof(FanCmdRequest));
  fanAckQueue = xQueueCreate(8,  sizeof(FanAckItem));

  // Wi-Fi STA first so radio locks onto router/hotspot channel
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);  // Critical: keep radio awake so ESP-NOW frames aren't missed
  // mqttTask owns reconnect timing; don't run a second reconnect loop in the core.
  WiFi.setAutoReconnect(false);
  WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) {
    (void)event;
    uint8_t reason = info.wifi_sta_disconnected.reason;
    if (wifiWasConnected && !wifiOutage) {
      wifiOutage = true;
      wifiDisconnectedMs = millis();
      wifiDrops.fetch_add(1);
    }
    const char *hint = "connection lost; see Wi-Fi reason code";
    switch (reason) {
      case WIFI_REASON_NO_AP_FOUND:
        hint = "SSID not found; check hotspot is on and uses 2.4 GHz";
        break;
      case WIFI_REASON_AUTH_FAIL:
        hint = "authentication failed; check password and hotspot security";
        break;
      case WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT:
      case WIFI_REASON_HANDSHAKE_TIMEOUT:
        hint = "handshake timed out; check password, signal and hotspot security";
        break;
      case WIFI_REASON_NO_AP_FOUND_W_COMPATIBLE_SECURITY:
      case WIFI_REASON_NO_AP_FOUND_IN_AUTHMODE_THRESHOLD:
        hint = "no compatible hotspot security; check WPA2 settings";
        break;
    }
    Serial.printf("[GW %lu] [WIFI] disconnected reason=%u at %lu ms (%s)\n",
                  millis(), reason, millis(), hint);
  }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t) {
    if (wifiOutage) {
      Serial.printf("[GW %lu] [WIFI] reconnected after %.1f s, drops=%lu\n",
                    millis(), (uint32_t)(millis() - wifiDisconnectedMs) / 1000.0,
                    (unsigned long)getWifiDrops());
    }
    wifiWasConnected = true;
    wifiOutage = false;
  }, ARDUINO_EVENT_WIFI_STA_GOT_IP);

  Serial.printf("[GW %lu] Connecting to Wi-Fi \"%s\"...\n", millis(), WIFI_SSID);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  // Core 3.x creates the STA network interface in begin(), not in mode().
  // Read the driver MAC after begin so this works even while the AP is offline.
  uint8_t staMac[6] = {};
  esp_err_t macErr = esp_wifi_get_mac(WIFI_IF_STA, staMac);
  if (macErr == ESP_OK && (staMac[0] | staMac[1] | staMac[2] | staMac[3] | staMac[4] | staMac[5])) {
    Serial.printf("[GW %lu] Gateway STA MAC: %02X:%02X:%02X:%02X:%02X:%02X (copy into node_a & node_b config.h!)\n",
                  millis(), staMac[0], staMac[1], staMac[2], staMac[3], staMac[4], staMac[5]);
  } else {
    Serial.printf("[GW %lu] ERR: Cannot read Gateway STA MAC (%s); do not copy a zero MAC\n",
                  millis(), esp_err_to_name(macErr));
  }
  uint32_t waitStart = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - waitStart < 10000UL)) {
    delay(250);
    Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[GW %lu] Wi-Fi connected! IP=%s channel=%d RSSI=%d\n",
                  (unsigned long)millis(), WiFi.localIP().toString().c_str(),
                  (int)WiFi.channel(), (int)WiFi.RSSI());
  } else {
    Serial.printf("[GW %lu] WARN: Wi-Fi not connected yet (channel=%d); mqttTask will keep retrying\n",
                  (unsigned long)millis(), (int)WiFi.channel());
  }

  // Init ESP-NOW AFTER Wi-Fi setup
  if (esp_now_init() != ESP_OK) {
    Serial.println("[GW] FATAL: esp_now_init failed, restarting in 3s...");
    delay(3000);
    ESP.restart();
  }
  esp_now_register_recv_cb(onEspNowRecv);
  esp_now_register_send_cb(onEspNowSent);

  initWatchdog();
  initOta();

  // Launch FreeRTOS tasks
  xTaskCreate(espnowRxTask, "espnowRx", 4096, nullptr, 4, &espnowRxTaskHandle);
  xTaskCreate(logicTask,    "logic",    4096, nullptr, 3, &logicTaskHandle);
  xTaskCreate(sensorTask,   "sensor",   3072, nullptr, 2, &sensorTaskHandle);
  xTaskCreatePinnedToCore(mqttTask, "mqtt", 8192, nullptr, 2, &mqttTaskHandle, 1);
  xTaskCreate(notifyTask,   "notify",   6144, nullptr, 1, &notifyTaskHandle);

  Serial.println("Keys: [s] stats | [r] reset | [f] toggle fan | [a] cycle mode | [x] toggle TRAIN | [t] test alert | [m] shadow JSON | [h] help");
}

void loop() {
  static uint32_t lastHealthMs = 0;

#if ENABLE_OTA
  ArduinoOTA.handle();
#endif

  handleSerialCli();

  uint32_t now = millis();
  if (now - lastHealthMs >= HEALTH_LOG_INTERVAL_MS) {
    lastHealthMs = now;
    logHealthDiagnostics();
  }

  vTaskDelay(pdMS_TO_TICKS(50));
}
