#include <math.h>
#include <stdio.h>
#include <string.h>
#include <esp_system.h>
#include "gateway_types.h"
#include "ai_models.h"

// -----------------------------------------------------------------------------
// Fan Control Mode Accessors
// -----------------------------------------------------------------------------
const char *fanControlModeName(uint8_t mode) {
  switch (mode) {
    case FAN_MODE_RULE:  return "RULE";
    case FAN_MODE_AI:    return "AI";
    case FAN_MODE_TRAIN: return "TRAIN";
    default:             return "UNKNOWN";
  }
}

void setFanControlMode(uint8_t mode) {
  if (mode != FAN_MODE_RULE && mode != FAN_MODE_AI && mode != FAN_MODE_TRAIN) {
    return;
  }
  if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
    gState.fanCtrlMode = mode;
    xSemaphoreGive(stateMutex);
  }
  Serial.printf("[GW %lu] Fan control mode -> %s (%u)\n",
                millis(), fanControlModeName(mode), mode);

  FridgeEventItem evItem = {};
  uint64_t ts = getEpochMs();
  snprintf(evItem.json, sizeof(evItem.json),
           "{\"ev\":\"system\",\"code\":\"FAN_MODE\",\"msg\":\"โหมดพัดลมเปลี่ยนเป็น %s\",\"ts\":%llu}",
           fanControlModeName(mode), (unsigned long long)ts);
  xQueueSend(eventQueue, &evItem, 0);
}

uint8_t getFanControlMode() {
  uint8_t mode = FAN_CTRL_MODE_DEFAULT;
  if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    mode = gState.fanCtrlMode;
    xSemaphoreGive(stateMutex);
  }
  return mode;
}

// -----------------------------------------------------------------------------
// Phase 2 AI Hook (Contract §7 & §11)
// -----------------------------------------------------------------------------
static void sanitizeFeatures(const Features &f, float &tAir, float &tFood,
                             float &roomT, float &roomH) {
  tAir  = f.tAirC;
  tFood = isnan(f.tFoodC) ? (f.tAirC + 0.3f) : f.tFoodC;
  roomT = isnan(f.roomT)  ? 28.0f : f.roomT;
  roomH = isnan(f.roomH)  ? 60.0f : f.roomH;
}

float predictRecoverySeconds(const Features &f) {
  if (isnan(f.tAirC)) {
    return -1.0f;  // Primary air temperature missing -> cannot evaluate model
  }
  float tAir, tFood, roomT, roomH;
  sanitizeFeatures(f, tAir, tFood, roomT, roomH);
  // The model takes the fan run length; while the fan is on assume a typical rule-length run
  float fanDurS = f.fanOn ? (float)FAN_RULE_DURATION_S : 0.0f;
  return ai_predict_recovery_s(
    tAir, tFood, roomT, roomH, (float)f.doorOpenS, f.compOn, fanDurS
  );
}

// -----------------------------------------------------------------------------
// Scalability / PDR Metrics Helpers
// -----------------------------------------------------------------------------
float computeNodePdr(const NodeStats &ns) {
  if (!ns.hasFirstSeq || ns.uniqueRx == 0) {
    return 0.0f;
  }
  uint16_t span = (uint16_t)(ns.lastSeq - ns.firstSeq);
  uint32_t expected = (uint32_t)span + 1UL;
  if (expected == 0) {
    return 100.0f;
  }
  float pdr = (100.0f * (float)ns.uniqueRx) / (float)expected;
  if (pdr > 100.0f) {
    pdr = 100.0f;
  }
  return pdr;
}

uint32_t computeNodeMissed(const NodeStats &ns) {
  if (!ns.hasFirstSeq) {
    return 0;
  }
  uint16_t span = (uint16_t)(ns.lastSeq - ns.firstSeq);
  uint32_t expected = (uint32_t)span + 1UL;
  return (expected > ns.uniqueRx) ? (expected - ns.uniqueRx) : 0;
}

// -----------------------------------------------------------------------------
// Alert Emit Helper
// -----------------------------------------------------------------------------
static void emitAlert(const char *code, const char *discordMsg, const char *shortMsg) {
  DiscordAlertItem dItem = {};
  snprintf(dItem.code, sizeof(dItem.code), "%s", code);
  snprintf(dItem.message, sizeof(dItem.message), "%s", discordMsg);
  xQueueSend(alertQueue, &dItem, 0);

  FridgeEventItem evItem = {};
  uint64_t ts = getEpochMs();
  snprintf(evItem.json, sizeof(evItem.json),
           "{\"ev\":\"alert\",\"code\":\"%s\",\"msg\":\"%s\",\"ts\":%llu}",
           code, shortMsg, (unsigned long long)ts);
  xQueueSend(eventQueue, &evItem, 0);

  Serial.printf("[GW %lu] ALERT %s: %s\n", millis(), code, shortMsg);
}

// -----------------------------------------------------------------------------
// Periodic Rule Evaluation (called every 500 ms from logicTask)
// -----------------------------------------------------------------------------
void evaluateRulesAndFan(uint32_t nowMs) {
  // Latch states (fire once, re-arm only after condition clears)
  static bool doorAlertFired       = false;
  static bool compAlertFired       = false;
  static bool tempAlertFired       = false;
  static bool nodeOfflineFired[MAX_NODES] = {false};

  static uint32_t compOffSinceMs   = 0;
  static uint32_t tempHighSinceMs  = 0;
  static uint32_t lastAiFanCmdMs   = 0;
  static float    preOpenAirC      = AI_TARGET_RECOVERY_AIR_C;

  // Recovery Episode Tracker (for logging real training data on door close)
  struct RecoveryEpisode {
    bool     active;
    uint32_t startMs;
    float    tAir;
    float    tFood;
    float    roomT;
    float    roomH;
    uint32_t doorOpenS;
    uint8_t  compOn;
    uint8_t  fanOn;
    uint16_t fanDurS;
    uint8_t  mode;
    float    targetAirC;
    uint8_t  belowCount;
  };
  static RecoveryEpisode ep = {};

  // Snapshot state under mutex
  float    tAirC, tFoodC, roomT, roomH;
  uint8_t  compOn, doorOpen, fanOn, fanCtrlMode;
  uint32_t doorOpenMs, doorEdgeRxMs, lastOpenDurMs;
  bool     doorClosedPending;
  NodeStats nodeCopy[MAX_NODES];

  if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(50)) != pdTRUE) {
    return;
  }
  tAirC             = gState.tAirC;
  tFoodC            = gState.tFoodC;
  roomT             = gState.roomT;
  roomH             = gState.roomH;
  compOn            = gState.compOn;
  doorOpen          = gState.doorOpen;
  fanOn             = gState.fanOn;
  fanCtrlMode       = gState.fanCtrlMode;
  doorOpenMs        = gState.doorOpenMs;
  doorEdgeRxMs      = gState.doorEdgeRxMs;
  lastOpenDurMs     = gState.lastDoorOpenDurMs;
  doorClosedPending = gState.doorClosedPendingRule;
  gState.doorClosedPendingRule = false;
  memcpy(nodeCopy, gState.nodes, sizeof(nodeCopy));
  xSemaphoreGive(stateMutex);

  if (!doorOpen && !isnan(tAirC) && !ep.active) {
    preOpenAirC = tAirC;
  }

  // Compute Phase 2 AI recovery prediction (seconds; -1.0 if t_air is NAN)
  uint32_t featDoorOpenS = doorOpen ? (doorOpenMs / 1000UL) : (lastOpenDurMs / 1000UL);
  Features feat = {
    tAirC, tFoodC, roomT, roomH, featDoorOpenS, compOn, fanOn
  };
  float predS = predictRecoverySeconds(feat);

  bool anyAlertEvent = false;
  char activeAlert[32] = "";

  // 1) DOOR_LEFT_OPEN
  uint32_t doorOpenS = doorOpen ? (doorOpenMs / 1000UL) : 0;
  bool doorCond = (doorOpen != 0) && (doorOpenS > DOOR_OPEN_ALERT_S);
  if (doorCond) {
    snprintf(activeAlert, sizeof(activeAlert), "DOOR_LEFT_OPEN");
    if (!doorAlertFired) {
      doorAlertFired = true;
      anyAlertEvent = true;
      char dMsg[256], sMsg[128];
      if (!isnan(tFoodC)) {
        snprintf(dMsg, sizeof(dMsg),
                 "\xF0\x9F\x9A\xA8 [DOOR_LEFT_OPEN] Fridge door left open for %lu s (t_food=%.1f C)",
                 (unsigned long)doorOpenS, tFoodC);
      } else {
        snprintf(dMsg, sizeof(dMsg),
                 "\xF0\x9F\x9A\xA8 [DOOR_LEFT_OPEN] Fridge door left open for %lu s",
                 (unsigned long)doorOpenS);
      }
      snprintf(sMsg, sizeof(sMsg), "Door open %lu s", (unsigned long)doorOpenS);
      emitAlert("DOOR_LEFT_OPEN", dMsg, sMsg);
    }
  } else if (!doorOpen) {
    doorAlertFired = false;
  }

  // 2) TEMP_HIGH (t_food > TEMP_HIGH_C for > 5 min)
  if (!isnan(tFoodC) && tFoodC > TEMP_HIGH_C) {
    if (tempHighSinceMs == 0) {
      tempHighSinceMs = nowMs;
    }
    if ((nowMs - tempHighSinceMs) > (TEMP_HIGH_ALERT_MIN * 60000UL)) {
      if (activeAlert[0] == '\0') {
        snprintf(activeAlert, sizeof(activeAlert), "TEMP_HIGH");
      }
      if (!tempAlertFired) {
        tempAlertFired = true;
        anyAlertEvent = true;
        char dMsg[256], sMsg[128];
        snprintf(dMsg, sizeof(dMsg),
                 "\xF0\x9F\x94\xA5 [TEMP_HIGH] t_food=%.2f C (> %.1f C for > %lu min)",
                 tFoodC, TEMP_HIGH_C, (unsigned long)TEMP_HIGH_ALERT_MIN);
        snprintf(sMsg, sizeof(sMsg), "t_food=%.2f C", tFoodC);
        emitAlert("TEMP_HIGH", dMsg, sMsg);
      }
    }
  } else {
    tempHighSinceMs = 0;
    tempAlertFired = false;
  }

  // 3) COMPRESSOR_STOPPED (comp == 0 for > 45 min while door closed)
  if (COMP_OFF_ALERT_ENABLED && nodeCopy[NODE_B].seen && compOn == 0 && doorOpen == 0) {
    if (compOffSinceMs == 0) {
      compOffSinceMs = nowMs;
    }
    if ((nowMs - compOffSinceMs) > (COMP_OFF_ALERT_MIN * 60000UL)) {
      if (activeAlert[0] == '\0') {
        snprintf(activeAlert, sizeof(activeAlert), "COMPRESSOR_STOPPED");
      }
      if (!compAlertFired) {
        compAlertFired = true;
        anyAlertEvent = true;
        char dMsg[256], sMsg[128];
        snprintf(dMsg, sizeof(dMsg),
                 "\xE2\x9A\xA0\xEF\xB8\x8F [COMPRESSOR_STOPPED] Compressor off > %lu min while door closed",
                 (unsigned long)COMP_OFF_ALERT_MIN);
        snprintf(sMsg, sizeof(sMsg), "Comp off > %lu min", (unsigned long)COMP_OFF_ALERT_MIN);
        emitAlert("COMPRESSOR_STOPPED", dMsg, sMsg);
      }
    }
  } else {
    compOffSinceMs = 0;
    compAlertFired = false;
  }

  // 4) NODE_OFFLINE (no packet from a node for > 30 s)
  for (int id = NODE_A; id <= NODE_B; id++) {
    bool offline = nodeCopy[id].seen
                   ? ((nowMs - nodeCopy[id].lastRxMs) > (NODE_OFFLINE_S * 1000UL))
                   : (nowMs > (NODE_OFFLINE_S * 1000UL));
    if (offline) {
      if (activeAlert[0] == '\0') {
        snprintf(activeAlert, sizeof(activeAlert), "NODE_OFFLINE");
      }
      if (!nodeOfflineFired[id]) {
        nodeOfflineFired[id] = true;
        anyAlertEvent = true;
        char nodeName = (id == NODE_A) ? 'A' : 'B';
        uint32_t ageS = nodeCopy[id].seen ? ((nowMs - nodeCopy[id].lastRxMs) / 1000UL) : (nowMs / 1000UL);
        char dMsg[256], sMsg[128];
        snprintf(dMsg, sizeof(dMsg),
                 "\xF0\x9F\x93\xB5 [NODE_OFFLINE] Node %c offline (%lu s without packets)",
                 nodeName, (unsigned long)ageS);
        snprintf(sMsg, sizeof(sMsg), "Node %c offline %lus", nodeName, (unsigned long)ageS);
        emitAlert("NODE_OFFLINE", dMsg, sMsg);
      }
    } else if (nodeCopy[id].seen) {
      nodeOfflineFired[id] = false;
    }
  }

  // Update derived fields in shared state
  if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
    gState.predRecoveryS = predS;
    snprintf(gState.alertCode, sizeof(gState.alertCode), "%s", activeAlert);
    if (anyAlertEvent) {
      gState.immediateShadowReq = true;
    }
    xSemaphoreGive(stateMutex);
  }

  // ---------------------------------------------------------------------------
  // Fan Control Decision (FAN_MODE_TRAIN / FAN_MODE_AI / FAN_MODE_RULE)
  // ---------------------------------------------------------------------------
  uint8_t  chosenFanOn   = 0;
  uint16_t chosenFanDurS = 0;
  bool     decidedOnClose = false;

  if (doorClosedPending) {
    decidedOnClose = true;
    uint32_t closeOpenS = lastOpenDurMs / 1000UL;

    if (fanCtrlMode == FAN_MODE_TRAIN) {
      // Random-training mode: 50/50 explore fan ON vs OFF for balanced dataset
      uint32_t rnd = esp_random();
      if ((rnd & 1U) != 0U) {
        uint16_t span = (uint16_t)(AI_TRAIN_MAX_DUR_S - AI_TRAIN_MIN_DUR_S + 1);
        chosenFanOn   = 1;
        chosenFanDurS = (uint16_t)(AI_TRAIN_MIN_DUR_S + ((rnd >> 1) % span));

        FanCmdRequest req = {};
        req.fanOn          = 1;
        req.durationS      = chosenFanDurS;
        req.reason         = 3;  // 3 = random-training
        req.triggerMs      = doorEdgeRxMs;
        req.logDoorLatency = true;
        xQueueSend(fanReqQueue, &req, 0);
      } else {
        chosenFanOn   = 0;
        chosenFanDurS = 0;
      }
      Serial.printf("[GW %lu] TRAIN door_close open=%lus -> fan=%u dur=%us (reason=3)\n",
                    nowMs, (unsigned long)closeOpenS, chosenFanOn, chosenFanDurS);
    } else if (fanCtrlMode == FAN_MODE_AI && !isnan(tAirC)) {
      float sAir, sFood, sRoomT, sRoomH;
      sanitizeFeatures(feat, sAir, sFood, sRoomT, sRoomH);

      float predOff = 0.0f, predOn = 0.0f, prob = 0.0f;
      uint16_t recDurS = 0;
      uint8_t recOn = ai_recommend_fan(
        sAir, sFood, sRoomT, sRoomH, (float)closeOpenS, compOn,
        AI_FAN_MIN_GAIN_S, AI_FAN_MIN_DUR_S, AI_FAN_MAX_DUR_S,
        &predOff, &predOn, &prob, &recDurS
      );

      Serial.printf("[GW %lu] AI_FAN door_close pred_off=%.1fs pred_on=%.1fs gain=%.1fs prob=%.2f -> fan=%u dur=%us\n",
                    nowMs, predOff, predOn, predOff - predOn, prob, recOn, recDurS);

      if (recOn) {
        chosenFanOn    = 1;
        chosenFanDurS  = recDurS;
        lastAiFanCmdMs = nowMs;

        FanCmdRequest req = {};
        req.fanOn          = 1;
        req.durationS      = recDurS;
        req.reason         = 2;  // 2 = ai
        req.triggerMs      = doorEdgeRxMs;
        req.logDoorLatency = true;
        xQueueSend(fanReqQueue, &req, 0);

        FridgeEventItem evItem = {};
        uint64_t ts = getEpochMs();
        snprintf(evItem.json, sizeof(evItem.json),
                 "{\"ev\":\"fan_cmd\",\"fan\":1,\"duration_s\":%u,\"msg\":\"AI เปิดพัดลม %us (ลดเวลาคืนเย็น %.0f→%.0f วิ)\",\"ts\":%llu}",
                 recDurS, recDurS, predOff, predOn, (unsigned long long)ts);
        xQueueSend(eventQueue, &evItem, 0);
      }
    } else {
      // Phase 1 Rule-based Fan Control
#if FAN_RULE_ON_DOOR_CLOSE
      bool warmAir = (!isnan(tAirC) && tAirC >= FAN_RULE_TEMP_C);
      if (lastOpenDurMs >= FAN_RULE_MIN_OPEN_MS || warmAir) {
        chosenFanOn   = 1;
        chosenFanDurS = FAN_RULE_DURATION_S;

        FanCmdRequest req = {};
        req.fanOn          = 1;
        req.durationS      = FAN_RULE_DURATION_S;
        req.reason         = 1;  // 1 = rule
        req.triggerMs      = doorEdgeRxMs;
        req.logDoorLatency = true;
        xQueueSend(fanReqQueue, &req, 0);
      }
#endif
    }

    // Start tracking recovery episode for real-world dataset logging
    if (!isnan(tAirC)) {
      float sAir, sFood, sRoomT, sRoomH;
      sanitizeFeatures(feat, sAir, sFood, sRoomT, sRoomH);

      ep.active     = true;
      ep.startMs    = nowMs;
      ep.tAir       = sAir;
      ep.tFood      = sFood;
      ep.roomT      = sRoomT;
      ep.roomH      = sRoomH;
      ep.doorOpenS  = closeOpenS;
      ep.compOn     = compOn;
      ep.fanOn      = chosenFanOn;
      ep.fanDurS    = chosenFanDurS;
      ep.mode       = fanCtrlMode;
      float goal    = preOpenAirC + 0.4f;
      ep.targetAirC = (goal < AI_TARGET_RECOVERY_AIR_C) ? goal : AI_TARGET_RECOVERY_AIR_C;
      ep.belowCount = 0;
    }
  } else if (fanCtrlMode == FAN_MODE_AI && !doorOpen && !fanOn && !isnan(tAirC) &&
             tAirC >= FAN_RULE_TEMP_C && (nowMs - lastAiFanCmdMs) >= AI_FAN_COOLDOWN_MS) {
    // Autonomous AI check while door is closed if air stays warm
    float sAir, sFood, sRoomT, sRoomH;
    sanitizeFeatures(feat, sAir, sFood, sRoomT, sRoomH);

    float predOff = 0.0f, predOn = 0.0f, prob = 0.0f;
    uint16_t recDurS = 0;
    uint8_t recOn = ai_recommend_fan(
      sAir, sFood, sRoomT, sRoomH, (float)(lastOpenDurMs / 1000UL), compOn,
      AI_FAN_MIN_GAIN_S, AI_FAN_MIN_DUR_S, AI_FAN_MAX_DUR_S,
      &predOff, &predOn, &prob, &recDurS
    );
    if (recOn) {
      lastAiFanCmdMs = nowMs;
      Serial.printf("[GW %lu] AI_FAN warm_air pred_off=%.1fs pred_on=%.1fs prob=%.2f -> fan=1 dur=%us\n",
                    nowMs, predOff, predOn, prob, recDurS);

      FanCmdRequest req = {};
      req.fanOn          = 1;
      req.durationS      = recDurS;
      req.reason         = 2;  // 2 = ai
      req.triggerMs      = nowMs;
      req.logDoorLatency = false;
      xQueueSend(fanReqQueue, &req, 0);

      FridgeEventItem evItem = {};
      uint64_t ts = getEpochMs();
      snprintf(evItem.json, sizeof(evItem.json),
               "{\"ev\":\"fan_cmd\",\"fan\":1,\"duration_s\":%u,\"msg\":\"AI เปิดพัดลม %us (t_air=%.1f°C)\",\"ts\":%llu}",
               recDurS, recDurS, sAir, (unsigned long long)ts);
      xQueueSend(eventQueue, &evItem, 0);
    }
  }

  // ---------------------------------------------------------------------------
  // Recovery Episode Completion Logger (Part 1 dataset collector)
  // ---------------------------------------------------------------------------
  if (ep.active && !decidedOnClose) {
    if (doorOpen) {
      ep.active = false;  // Door reopened before cooling completed
    } else if (!isnan(tAirC)) {
      uint32_t elapsedMs = nowMs - ep.startMs;
      bool reachedTarget = false;
      if (tAirC <= ep.targetAirC) {
        ep.belowCount++;
        if (ep.belowCount >= 2) {
          reachedTarget = true;
        }
      } else {
        ep.belowCount = 0;
      }

      if (reachedTarget || elapsedMs >= (AI_RECOVERY_TIMEOUT_S * 1000UL)) {
        float recS = (float)elapsedMs / 1000.0f;
        ep.active = false;

        Serial.printf("[GW %lu] RECOVERY_LOG t_air=%.2f t_food=%.2f room_t=%.2f room_h=%.2f door_open_s=%lu comp=%u fan=%u fan_dur_s=%u mode=%u recovery_s=%.1f\n",
                      nowMs, ep.tAir, ep.tFood, ep.roomT, ep.roomH,
                      (unsigned long)ep.doorOpenS, ep.compOn, ep.fanOn,
                      ep.fanDurS, ep.mode, recS);

        FridgeEventItem evItem = {};
        uint64_t ts = getEpochMs();
        snprintf(evItem.json, sizeof(evItem.json),
                 "{\"ev\":\"recovery_log\",\"t_air\":%.2f,\"t_food\":%.2f,\"room_t\":%.1f,\"room_h\":%.1f,\"door_open_s\":%lu,\"comp\":%u,\"fan\":%u,\"fan_dur_s\":%u,\"recovery_s\":%.1f,\"ts\":%llu}",
                 ep.tAir, ep.tFood, ep.roomT, ep.roomH,
                 (unsigned long)ep.doorOpenS, ep.compOn, ep.fanOn, ep.fanDurS, recS,
                 (unsigned long long)ts);
        xQueueSend(eventQueue, &evItem, 0);
      }
    }
  }
}
