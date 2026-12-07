#pragma once
#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/queue.h>
#include "config.h"
#include "espnow_protocol.h"

// Per-node runtime & PDR table (indexed by NodeId for Scalability II)
struct NodeStats {
  bool     seen;
  bool     peerAdded;
  uint8_t  mac[6];
  int8_t   rssi;
  bool     hasFirstSeq;
  uint16_t firstSeq;
  uint16_t lastSeq;
  uint32_t uniqueRx;
  uint32_t dupRx;
  uint32_t badRx;
  uint32_t lastRxMs;
  uint32_t lastSenderMs;
  bool     hasTypeSeq[6];
  uint16_t lastSeqByType[6];
};

// Shared system state protected by stateMutex
struct GatewayState {
  // Node A telemetry
  float    tAirC;
  float    tFoodC;
  uint16_t ldrRaw;
  uint8_t  lightOn;
  uint8_t  fanOn;

  // Node B telemetry
  float    vibRmsG;
  uint8_t  compOn;
  uint8_t  doorOpen;
  uint32_t doorOpenMs;
  uint16_t doorEvents;

  // Gateway local sensors
  float    roomT;
  float    roomH;
  uint8_t  pir;

  // Derived & AI (Phase 2 hook)
  float    predRecoveryS;  // -1.0 = model not deployed yet
  uint8_t  anomaly;        // 0 in Phase 1
  char     alertCode[32];  // Current active alert code or ""

  // Door-edge timing for latency metric & post-close fan rule
  uint32_t doorEdgeRxMs;
  bool     doorClosedPendingRule;
  uint32_t lastDoorOpenDurMs;
  uint8_t  fanCtrlMode;    // FAN_MODE_RULE / FAN_MODE_AI / FAN_MODE_TRAIN

  // Scalability: per-node table indexed by NodeId
  NodeStats nodes[MAX_NODES];

  // Store-and-forward count & OTA flag
  uint16_t sfBuffered;
  volatile bool otaInProgress;
  volatile bool immediateShadowReq;
};

// Feature vector for Phase 2 AI recovery prediction
struct Features {
  float    tAirC;
  float    tFoodC;
  float    roomT;
  float    roomH;
  uint32_t doorOpenS;
  uint8_t  compOn;
  uint8_t  fanOn;
};

// Queue item: raw ESP-NOW frame from Wi-Fi callback
struct EspNowRxFrame {
  uint8_t  mac[6];
  int8_t   rssi;
  uint8_t  data[64];
  int      len;
  uint32_t rxMs;
};

// Queue item: event to publish to @msg/fridge/event
struct FridgeEventItem {
  char json[220];
};

// Queue item: Discord alert notification
struct DiscordAlertItem {
  char code[32];
  char message[256];
};

// Queue item: FanCmd request to send to Node A
struct FanCmdRequest {
  uint8_t  fanOn;
  uint16_t durationS;
  uint8_t  reason;     // 0=manual, 1=rule, 2=ai, 3=random-training
  uint32_t triggerMs;  // For LAT door_edge->fan_cmd logging
  bool     logDoorLatency;
};

// Queue item: ACK received from Node A for MSG_FAN_CMD
struct FanAckItem {
  uint16_t ackedSeq;
  uint32_t rxMs;
};

// Global shared instances (defined in gateway.ino)
extern GatewayState      gState;
extern SemaphoreHandle_t stateMutex;
// Serializes TLS handshakes (Blynk MQTT vs Discord HTTPS): two concurrent
// mbedTLS handshakes exhaust heap and fail certificate verification.
extern SemaphoreHandle_t tlsMutex;
extern QueueHandle_t     rxQueue;
extern QueueHandle_t     eventQueue;
extern QueueHandle_t     alertQueue;
extern QueueHandle_t     fanReqQueue;
extern QueueHandle_t     fanAckQueue;

extern TaskHandle_t espnowRxTaskHandle;
extern TaskHandle_t sensorTaskHandle;
extern TaskHandle_t logicTaskHandle;
extern TaskHandle_t mqttTaskHandle;
extern TaskHandle_t notifyTaskHandle;

// Cross-module functions
float       predictRecoverySeconds(const Features &f);
void        evaluateRulesAndFan(uint32_t nowMs);
void        setFanControlMode(uint8_t mode);
uint8_t     getFanControlMode();
const char *fanControlModeName(uint8_t mode);
void        resetAllStats();
float    computeNodePdr(const NodeStats &ns);
uint32_t computeNodeMissed(const NodeStats &ns);
uint64_t getEpochMs();
uint32_t getWifiDrops();
void     printLastShadowJson();
void     enqueueTestAlert(const char *source);

void     mqttTask(void *pvParams);
void     notifyTask(void *pvParams);
