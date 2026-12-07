#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <esp_task_wdt.h>
#include <esp_arduino_version.h>
#include <sys/time.h>
#include <esp_sntp.h>
#include <atomic>
#include <math.h>
#include <ctype.h>

#include "config.h"
#include "secrets_loader.h"
#include "gateway_types.h"
#include "http_clock.h"

// -----------------------------------------------------------------------------
// Compact Store-and-Forward Snapshot (300 entries in RAM ~ 13 KB)
// TODO(phase2): Persist ring buffer to LittleFS across power loss
// -----------------------------------------------------------------------------
struct SfSnapshot
{
  uint64_t ts;
  float tAir;
  float tFood;
  float vib;
  float roomT;
  float roomH;
  uint16_t doorOpenS;
  uint16_t seqA;
  uint16_t seqB;
  float pdrA;
  float pdrB;
  int8_t rssi;
  uint32_t uptimeS;
  uint8_t light;
  uint8_t door;
  uint8_t comp;
  uint8_t fan;
  uint8_t pir;
};

static SfSnapshot sfRing[SF_CAPACITY];
static uint16_t sfHead = 0;
static uint16_t sfTail = 0;
static uint16_t sfCount = 0;
static uint32_t sfDrops = 0;

#if !ALLOW_INSECURE_TLS
extern const uint8_t gatewayCaBundleStart[] asm("_binary_x509_crt_bundle_start");
extern const uint8_t gatewayCaBundleEnd[] asm("_binary_x509_crt_bundle_end");
#endif

static WiFiClientSecure tlsClient;

static void configureGatewayTls()
{
#if ALLOW_INSECURE_TLS
  tlsClient.setInsecure();
#else
  tlsClient.setCACertBundle(gatewayCaBundleStart,
                           gatewayCaBundleEnd - gatewayCaBundleStart);
#endif
}

static PubSubClient mqttClient(tlsClient);

static char lastShadowBuf[MQTT_BUFFER_SIZE] = "{}";
static SemaphoreHandle_t shadowBufMutex = nullptr;
static uint8_t initialWifiCh = 0;
static bool ntpStarted = false;
static std::atomic<bool> ntpSynced{false};
static std::atomic<uint32_t> lastNtpSyncMs{0};

static void onNtpSync(struct timeval *)
{
  lastNtpSyncMs.store(millis());
  ntpSynced.store(true);
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------
uint64_t getEpochMs()
{
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  if (tv.tv_sec < 1700000000L)
  {
    return 0; // NTP not synced yet
  }
  return (uint64_t)tv.tv_sec * 1000ULL + (uint64_t)(tv.tv_usec / 1000ULL);
}

static bool syncClockFromHttp()
{
  // Time bootstrap only, like unauthenticated SNTP. No device credentials are
  // sent to this public endpoint; Blynk still verifies its TLS certificate.
  WiFiClient clockClient;
  HTTPClient http;
  http.setConnectTimeout(HTTP_TIME_TIMEOUT_MS);
  http.setTimeout(HTTP_TIME_TIMEOUT_MS);
  http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
  const char *headers[] = {"Date"};
  http.collectHeaders(headers, 1);
  if (!http.begin(clockClient, HTTP_TIME_URL))
    return false;
  int code = http.sendRequest("HEAD");
  String date = http.header("Date");
  http.end();
  // A simultaneous SNTP reply takes precedence over the fallback.
  if (getEpochMs() != 0)
    return true;
  time_t seconds = 0;
  if (code < 200 || code >= 400 || !parseHttpDateUtc(date.c_str(), seconds))
  {
    Serial.printf("[GW %lu] HTTP clock unavailable (HTTP %d, valid Date required)\n", millis(), code);
    return false;
  }
  struct timeval tv = {};
  tv.tv_sec = seconds;
  if (settimeofday(&tv, nullptr) != 0)
    return false;
  Serial.printf("[GW %lu] HTTP time synced! epoch_ms=%llu; Blynk TLS certificate verification enabled\n",
                millis(), (unsigned long long)getEpochMs());
  return true;
}

static float round2(float v)
{
  return roundf(v * 100.0f) / 100.0f;
}

static float round3(float v)
{
  return roundf(v * 1000.0f) / 1000.0f;
}

static void setJsonFloatOrNull(JsonObject obj, const char *key, float val, bool threeDecimals = false)
{
  if (isnan(val))
  {
    obj[key] = nullptr;
  }
  else
  {
    obj[key] = threeDecimals ? round3(val) : round2(val);
  }
}

void printLastShadowJson()
{
  if (shadowBufMutex == nullptr)
  {
    Serial.println(lastShadowBuf);
    return;
  }
  if (xSemaphoreTake(shadowBufMutex, pdMS_TO_TICKS(50)) == pdTRUE)
  {
    Serial.printf("[GW %lu] Last Shadow JSON:\n%s\n", millis(), lastShadowBuf);
    xSemaphoreGive(shadowBufMutex);
  }
}

static void sfPush(const SfSnapshot &snap)
{
  if (sfCount >= SF_CAPACITY)
  {
    // Drop oldest entry
    sfTail = (uint16_t)((sfTail + 1) % SF_CAPACITY);
    sfCount--;
    sfDrops++;
  }
  sfRing[sfHead] = snap;
  sfHead = (uint16_t)((sfHead + 1) % SF_CAPACITY);
  sfCount++;
  Serial.printf("[GW %lu] SF push n=%u drops=%lu\n",
                millis(), sfCount, (unsigned long)sfDrops);
}

static bool sfPop(SfSnapshot &out)
{
  if (sfCount == 0)
  {
    return false;
  }
  out = sfRing[sfTail];
  sfTail = (uint16_t)((sfTail + 1) % SF_CAPACITY);
  sfCount--;
  return true;
}

// -----------------------------------------------------------------------------
// Build Shadow JSON & Replay JSON (ArduinoJson v7)
// -----------------------------------------------------------------------------
static size_t buildShadowPayload(char *outBuf, size_t outSize, SfSnapshot *snapOut)
{
  GatewayState copy;
  if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(50)) != pdTRUE)
  {
    return 0;
  }
  copy = gState;
  gState.sfBuffered = sfCount;
  xSemaphoreGive(stateMutex);

  uint32_t nowMs = millis();
  uint32_t ageAS = copy.nodes[NODE_A].seen ? ((nowMs - copy.nodes[NODE_A].lastRxMs) / 1000UL) : 9999UL;
  uint32_t ageBS = copy.nodes[NODE_B].seen ? ((nowMs - copy.nodes[NODE_B].lastRxMs) / 1000UL) : 9999UL;
  uint16_t seqA = copy.nodes[NODE_A].lastSeq;
  uint16_t seqB = copy.nodes[NODE_B].lastSeq;
  uint32_t txFailA = computeNodeMissed(copy.nodes[NODE_A]);
  uint32_t txFailB = computeNodeMissed(copy.nodes[NODE_B]);
  float pdrA = computeNodePdr(copy.nodes[NODE_A]);
  float pdrB = computeNodePdr(copy.nodes[NODE_B]);
  uint32_t doorOpenS = copy.doorOpen ? (copy.doorOpenMs / 1000UL) : 0;
  uint32_t uptimeS = nowMs / 1000UL;
  uint64_t ts = getEpochMs();

  int8_t bestRssi = 0;
  if (copy.nodes[NODE_B].seen && copy.nodes[NODE_A].seen)
  {
    bestRssi = (copy.nodes[NODE_B].lastRxMs >= copy.nodes[NODE_A].lastRxMs)
                   ? copy.nodes[NODE_B].rssi
                   : copy.nodes[NODE_A].rssi;
  }
  else if (copy.nodes[NODE_B].seen)
  {
    bestRssi = copy.nodes[NODE_B].rssi;
  }
  else if (copy.nodes[NODE_A].seen)
  {
    bestRssi = copy.nodes[NODE_A].rssi;
  }
  else if (WiFi.status() == WL_CONNECTED)
  {
    bestRssi = (int8_t)WiFi.RSSI();
  }

  if (snapOut)
  {
    snapOut->ts = ts;
    snapOut->tAir = copy.tAirC;
    snapOut->tFood = copy.tFoodC;
    snapOut->vib = copy.vibRmsG;
    snapOut->roomT = copy.roomT;
    snapOut->roomH = copy.roomH;
    snapOut->doorOpenS = (uint16_t)doorOpenS;
    snapOut->seqA = seqA;
    snapOut->seqB = seqB;
    snapOut->pdrA = pdrA;
    snapOut->pdrB = pdrB;
    snapOut->rssi = bestRssi;
    snapOut->uptimeS = uptimeS;
    snapOut->light = copy.lightOn;
    snapOut->door = copy.doorOpen;
    snapOut->comp = copy.compOn;
    snapOut->fan = copy.fanOn;
    snapOut->pir = copy.pir;
  }

  JsonDocument doc;
  JsonObject data = doc["data"].to<JsonObject>();

  setJsonFloatOrNull(data, "t_air", copy.tAirC);
  setJsonFloatOrNull(data, "t_food", copy.tFoodC);
  data["light"] = copy.lightOn;
  data["door"] = copy.doorOpen;
  data["door_open_s"] = doorOpenS;
  setJsonFloatOrNull(data, "vib", copy.vibRmsG, true); // 3 decimals for 0.001 g resolution
  data["comp"] = copy.compOn;
  data["fan"] = copy.fanOn;
  setJsonFloatOrNull(data, "room_t", copy.roomT);
  setJsonFloatOrNull(data, "room_h", copy.roomH);
  data["pir"] = copy.pir;
  data["pred_recovery_s"] = (copy.predRecoveryS < 0.0f) ? -1 : round2(copy.predRecoveryS);
  data["anomaly"] = copy.anomaly;
  data["alert"] = copy.alertCode;
  data["seq_a"] = seqA;
  data["seq_b"] = seqB;
  data["age_a_s"] = ageAS;
  data["age_b_s"] = ageBS;
  data["tx_fail_a"] = txFailA;
  data["tx_fail_b"] = txFailB;
  data["pdr_a"] = round2(pdrA);
  data["pdr_b"] = round2(pdrB);
  data["buf"] = sfCount;
  data["rssi"] = bestRssi;
  data["uptime_s"] = uptimeS;
  data["fw"] = FW_VERSION;
  data["ts"] = ts;
  const bool ntpOk = ntpSynced.load() && ts > 0;
  data["ntp_ok"] = ntpOk ? 1 : 0;
  if (ntpOk)
    data["ntp_age_s"] = (uint32_t)(millis() - lastNtpSyncMs.load()) / 1000UL;
  data["wifi_drops"] = getWifiDrops();

  size_t n = serializeJson(doc, outBuf, outSize);
  if (n > 0 && shadowBufMutex != nullptr &&
      xSemaphoreTake(shadowBufMutex, pdMS_TO_TICKS(10)) == pdTRUE)
  {
    snprintf(lastShadowBuf, sizeof(lastShadowBuf), "%s", outBuf);
    xSemaphoreGive(shadowBufMutex);
  }
  return n;
}

static size_t buildReplayPayload(const SfSnapshot &s, char *outBuf, size_t outSize)
{
  JsonDocument doc;
  doc["replay"] = 1;
  doc["ts"] = s.ts;
  if (isnan(s.tAir))
    doc["t_air"] = nullptr;
  else
    doc["t_air"] = round2(s.tAir);
  if (isnan(s.tFood))
    doc["t_food"] = nullptr;
  else
    doc["t_food"] = round2(s.tFood);
  if (isnan(s.vib))
    doc["vib"] = nullptr;
  else
    doc["vib"] = round3(s.vib);
  if (isnan(s.roomT))
    doc["room_t"] = nullptr;
  else
    doc["room_t"] = round2(s.roomT);
  if (isnan(s.roomH))
    doc["room_h"] = nullptr;
  else
    doc["room_h"] = round2(s.roomH);
  doc["light"] = s.light;
  doc["door"] = s.door;
  doc["door_open_s"] = s.doorOpenS;
  doc["comp"] = s.comp;
  doc["fan"] = s.fan;
  doc["pir"] = s.pir;
  doc["seq_a"] = s.seqA;
  doc["seq_b"] = s.seqB;
  doc["pdr_a"] = round2(s.pdrA);
  doc["pdr_b"] = round2(s.pdrB);
  doc["rssi"] = s.rssi;
  doc["uptime_s"] = s.uptimeS;
  return serializeJson(doc, outBuf, outSize);
}

// -----------------------------------------------------------------------------
// MQTT Incoming Command Callback (@msg/fridge/cmd)
// -----------------------------------------------------------------------------
static char brokerHost[96] = BLYNK_MQTT_HOST;
static bool redirectPending = false;

static void onMqttMessage(char *topic, byte *payload, unsigned int length)
{
  if (strcmp(topic, "downlink/redirect") == 0)
  {
    char uri[128];
    if (length >= sizeof(uri))
      return;
    memcpy(uri, payload, length);
    uri[length] = 0;
    if (strncmp(uri, "mqtts://", 8) != 0)
      return;
    char *host = uri + 8;
    char *port = strchr(host, ':');
    if (port)
    {
      if (strcmp(port, ":8883") != 0)
        return;
      *port = 0;
    }
    size_t n = strlen(host);
    const char *suffix = ".blynk.cloud";
    if (n <= strlen(suffix) || n >= sizeof(brokerHost) ||
        strcmp(host + n - strlen(suffix), suffix) != 0)
      return;
    for (size_t i = 0; i < n; ++i)
    {
      if (!isalnum((unsigned char)host[i]) && host[i] != '.' && host[i] != '-')
        return;
    }
    snprintf(brokerHost, sizeof(brokerHost), "%s", host);
    redirectPending = true;
    return;
  }
  if (strcmp(topic, "downlink/ds/fan_cmd") == 0)
  {
    if (length != 1 || (payload[0] != '0' && payload[0] != '1'))
      return;
    FanCmdRequest req = {};
    req.fanOn = payload[0] == '1';
    req.durationS = 30;
    req.triggerMs = millis();
    xQueueSend(fanReqQueue, &req, 0);
    return;
  }
  if (strcmp(topic, "downlink/ds/fan_mode") == 0)
  {
    if (length == 1 && payload[0] >= '1' && payload[0] <= '3')
      setFanControlMode(payload[0] - '0');
    return;
  }
  if (strcmp(topic, TOPIC_CMD) != 0)
  {
    return;
  }

  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, payload, length);
  if (err)
  {
    Serial.printf("[GW %lu] WARN: bad JSON on %s (%s)\n", millis(), topic, err.c_str());
    return;
  }

  if (!doc["fan"].isNull())
  {
    FanCmdRequest req = {};
    req.fanOn = (doc["fan"].as<int>() != 0) ? 1 : 0;
    int duration = doc["duration_s"] | 30;
    if (!doc["fan"].is<int>() || (doc["fan"].as<int>() != 0 && doc["fan"].as<int>() != 1) || duration < 1 || duration > FAN_MAX_RUN_S)
      return;
    req.durationS = (uint16_t)duration;
    req.reason = 0; // 0 = manual
    req.triggerMs = millis();
    req.logDoorLatency = false;
    xQueueSend(fanReqQueue, &req, 0);
    Serial.printf("[GW %lu] MQTT CMD fan=%u dur=%us\n", millis(), req.fanOn, req.durationS);
  }

  if (!doc["fan_mode"].isNull())
  {
    const char *m = doc["fan_mode"] | "";
    if (strcmp(m, "ai") == 0)
    {
      setFanControlMode(FAN_MODE_AI);
    }
    else if (strcmp(m, "rule") == 0)
    {
      setFanControlMode(FAN_MODE_RULE);
    }
    else if (strcmp(m, "train") == 0)
    {
      setFanControlMode(FAN_MODE_TRAIN);
    }
  }
  else if (!doc["training_mode"].isNull())
  {
    setFanControlMode((doc["training_mode"].as<int>() != 0) ? FAN_MODE_TRAIN : FAN_MODE_AI);
  }
  else if (!doc["ai_mode"].isNull())
  {
    setFanControlMode((doc["ai_mode"].as<int>() != 0) ? FAN_MODE_AI : FAN_MODE_RULE);
  }

  if ((doc["test_alert"] | 0) == 1)
  {
    enqueueTestAlert("MQTT @msg/fridge/cmd");
  }
}

// -----------------------------------------------------------------------------
// MQTT Task (Core 1, Priority 2 — sole owner of PubSubClient)
// -----------------------------------------------------------------------------
// -----------------------------------------------------------------------------
// Network diagnostic: pinpoints whether DNS, raw IP routing, or the Blynk port
// fails when Wi-Fi is up but nothing reaches the Internet. No secrets are sent.
// -----------------------------------------------------------------------------
static void tcpProbe(const char *label, const IPAddress &ip, uint16_t port)
{
  WiFiClient probe;
  uint32_t t0 = millis();
  bool ok = probe.connect(ip, port, NET_DIAG_TCP_TIMEOUT_MS);
  Serial.printf("[GW %lu] NETDIAG TCP %s %s:%u -> %s (%lu ms)\n", millis(), label,
                ip.toString().c_str(), port, ok ? "OK" : "FAIL",
                (unsigned long)(millis() - t0));
  probe.stop();
}

static void runNetDiag()
{
  // DNS + TCP timeouts can add up past the task watchdog; bounded below.
  esp_task_wdt_delete(nullptr);
  Serial.printf("[GW %lu] NETDIAG ip=%s gw=%s mask=%s dns1=%s dns2=%s rssi=%d free_heap=%lu\n",
                millis(), WiFi.localIP().toString().c_str(),
                WiFi.gatewayIP().toString().c_str(), WiFi.subnetMask().toString().c_str(),
                WiFi.dnsIP(0).toString().c_str(), WiFi.dnsIP(1).toString().c_str(),
                WiFi.RSSI(), (unsigned long)ESP.getFreeHeap());

  // 1) Raw IP routing without DNS (Google DNS over TCP/53)
  tcpProbe("internet", IPAddress(8, 8, 8, 8), 53);

  // 2) DNS resolution of the Blynk broker
  IPAddress brokerIp;
  uint32_t t0 = millis();
  bool dnsOk = WiFi.hostByName(BLYNK_MQTT_HOST, brokerIp) == 1 && brokerIp != IPAddress(0, 0, 0, 0);
  Serial.printf("[GW %lu] NETDIAG DNS %s -> %s (%lu ms)\n", millis(), BLYNK_MQTT_HOST,
                dnsOk ? brokerIp.toString().c_str() : "FAIL",
                (unsigned long)(millis() - t0));

  // 3) TCP to the Blynk MQTT/TLS port (resolved IP, or the known sgp1 address)
  tcpProbe("blynk", dnsOk ? brokerIp : IPAddress(128, 199, 144, 129), BLYNK_MQTT_PORT);

  esp_task_wdt_add(nullptr);
  esp_task_wdt_reset();
}

void mqttTask(void *pvParams)
{
  (void)pvParams;
  esp_task_wdt_add(nullptr);

  shadowBufMutex = xSemaphoreCreateMutex();
  sntp_set_time_sync_notification_cb(onNtpSync);
  initialWifiCh = (uint8_t)WiFi.channel();
  Serial.printf("[GW] MQTT diagnostic v2; Arduino-ESP32 %d.%d.%d; IDF %s\n",
                ESP_ARDUINO_VERSION_MAJOR, ESP_ARDUINO_VERSION_MINOR,
                ESP_ARDUINO_VERSION_PATCH, ESP.getSdkVersion());
  if (!BLYNK_AUTH_TOKEN[0] || strstr(BLYNK_AUTH_TOKEN, "YOUR_") != nullptr)
  {
    Serial.println("[GW] Blynk not configured: set BLYNK_AUTH_TOKEN in secrets.h");
  }

  configureGatewayTls();
#if ALLOW_INSECURE_TLS
  Serial.println("[GW] !!! INSECURE TLS — DEV ONLY !!!");
#endif

  mqttClient.setServer(BLYNK_MQTT_HOST, BLYNK_MQTT_PORT);
  mqttClient.setBufferSize(MQTT_BUFFER_SIZE);
  mqttClient.setKeepAlive(MQTT_KEEPALIVE_S);
  mqttClient.setCallback(onMqttMessage);
  mqttClient.setSocketTimeout(15);
  tlsClient.setHandshakeTimeout(MQTT_TLS_HANDSHAKE_TIMEOUT_S);

  uint32_t backoffMs = MQTT_BACKOFF_MIN_MS;
  uint32_t nextReconnectMs = 0;
  // Allow an in-progress Wi-Fi scan/authentication to finish before retrying.
  uint32_t nextWifiRetryMs = millis() + 30000UL;
  uint32_t lastNtpAttemptMs = 0;
  uint32_t lastNtpStatusMs = 0;
  uint8_t ntpAttempt = 0;
  bool clockConfirmed = false;
  uint32_t nextHttpTimeAttemptMs = 0;
  uint32_t lastShadowPubMs = 0;
  uint32_t lastSfFlushMs = 0;
#if ALLOW_INSECURE_TLS
  uint32_t lastInsecureWarn = 0;
#endif
  uint32_t sfFlushedSession = 0;

  char pubBuf[MQTT_BUFFER_SIZE];

  for (;;)
  {
    esp_task_wdt_reset();
    uint32_t now = millis();

#if ALLOW_INSECURE_TLS
    if (now - lastInsecureWarn >= 60000UL)
    {
      lastInsecureWarn = now;
      Serial.printf("[GW %lu] !!! INSECURE TLS — DEV ONLY !!!\n", now);
    }
#endif

    // Pause publishing cleanly during OTA
    if (gState.otaInProgress)
    {
      if (mqttClient.connected())
      {
        mqttClient.disconnect();
      }
      vTaskDelay(pdMS_TO_TICKS(100));
      continue;
    }

    // 1) Maintain Wi-Fi connection
    if (WiFi.status() != WL_CONNECTED)
    {
      tlsClient.stop(); // Discard the old socket after a Wi-Fi disconnect.
      ntpStarted = false; // Restart SNTP when Wi-Fi returns, including after DNS changes.
      if ((int32_t)(now - nextWifiRetryMs) >= 0)
      {
        Serial.printf("[GW %lu] Wi-Fi disconnected, reconnecting...\n", now);
        if (!WiFi.reconnect())
        {
          Serial.printf("[GW %lu] WARN: Wi-Fi reconnect request failed\n", now);
        }
        nextWifiRetryMs = now + 30000UL;
      }
      // Still push store-and-forward snapshots if publish interval elapses while offline
      if (now - lastShadowPubMs >= PUBLISH_INTERVAL_MS)
      {
        lastShadowPubMs = now;
        SfSnapshot snap;
        buildShadowPayload(pubBuf, sizeof(pubBuf), &snap);
        sfPush(snap);
      }
      vTaskDelay(pdMS_TO_TICKS(100));
      continue;
    }
    nextWifiRetryMs = now + 30000UL;

    // Check if router channel changed after reconnect
    uint8_t curCh = (uint8_t)WiFi.channel();
    if (initialWifiCh == 0 && curCh > 0)
    {
      initialWifiCh = curCh;
    }
    else if (curCh > 0 && initialWifiCh > 0 && curCh != initialWifiCh)
    {
      Serial.printf("[GW %lu] !!! WARNING: WIFI CHANNEL CHANGED (%u -> %u) — NODES WILL RESCAN !!!\n",
                    now, initialWifiCh, curCh);
      initialWifiCh = curCh;
    }

    uint64_t epochMs = getEpochMs();

    // Run once when Wi-Fi is up, then repeat while the clock is still unsynced.
    static bool netDiagDone = false;
    static uint32_t lastNetDiagMs = 0;
    if (!netDiagDone || (epochMs == 0 && now - lastNetDiagMs >= NET_DIAG_INTERVAL_MS))
    {
      runNetDiag();
      netDiagDone = true;
      lastNetDiagMs = millis();
      now = millis();
    }

    if (!ntpStarted || (epochMs == 0 && now - lastNtpAttemptMs >= NTP_RETRY_INTERVAL_MS))
    {
      if (!ntpStarted)
        nextHttpTimeAttemptMs = now + HTTP_TIME_FALLBACK_DELAY_MS;
      const char *servers[] = {NTP_SERVER_1, NTP_SERVER_2, NTP_SERVER_3};
      const uint8_t first = ntpAttempt % 3;
      configTime(NTP_GMT_OFFSET_S, NTP_DAYLIGHT_OFFSET_S,
                 servers[first], servers[(first + 1) % 3], servers[(first + 2) % 3]);
      Serial.printf("[GW %lu] NTP sync attempt=%u primary=%s (MQTT/TLS waits for valid time)\n",
                    now, (unsigned)ntpAttempt + 1, servers[first]);
      ntpStarted = true;
      ++ntpAttempt;
      lastNtpAttemptMs = now;
      lastNtpStatusMs = now;
    }

    if (epochMs == 0 && (int32_t)(now - nextHttpTimeAttemptMs) >= 0)
    {
      Serial.printf("[GW %lu] NTP pending -> trying HTTP time fallback (no Auth Token sent)\n", now);
      esp_task_wdt_reset();
      syncClockFromHttp();
      esp_task_wdt_reset();
      now = millis();
      nextHttpTimeAttemptMs = now + HTTP_TIME_RETRY_MS;
      epochMs = getEpochMs();
    }

    // Certificate verification requires a valid clock.
    if (epochMs == 0)
    {
      if (now - lastNtpStatusMs >= NTP_STATUS_INTERVAL_MS)
      {
        lastNtpStatusMs = now;
        Serial.printf("[GW %lu] WAIT NTP: clock not synced; Blynk still offline. Check hotspot Internet/DNS/UDP 123\n", now);
      }
      // Keep collecting snapshots while waiting for time; unsynced timestamps remain 0.
      if (now - lastShadowPubMs >= PUBLISH_INTERVAL_MS)
      {
        lastShadowPubMs = now;
        SfSnapshot snap;
        buildShadowPayload(pubBuf, sizeof(pubBuf), &snap);
        sfPush(snap);
      }
      vTaskDelay(pdMS_TO_TICKS(100));
      continue;
    }
    if (!clockConfirmed)
    {
      clockConfirmed = true;
      Serial.printf("[GW %lu] Clock ready! epoch_ms=%llu; starting Blynk MQTT/TLS\n",
                    now, (unsigned long long)epochMs);
    }
    if (!BLYNK_AUTH_TOKEN[0] || strstr(BLYNK_AUTH_TOKEN, "YOUR_") != nullptr)
    {
      vTaskDelay(pdMS_TO_TICKS(100));
      continue;
    }

    // 2) Maintain MQTT/TLS connection with exponential backoff
    if (!mqttClient.connected())
    {
      static bool tlsWaitLogged = false;
      bool haveTlsSlot = false;
      if ((int32_t)(now - nextReconnectMs) >= 0)
      {
        // Wait for any Discord HTTPS handshake to finish; running two mbedTLS
        // handshakes at once ran the heap out during certificate verification.
        haveTlsSlot = xSemaphoreTake(tlsMutex, pdMS_TO_TICKS(TLS_MUTEX_WAIT_MS)) == pdTRUE;
        if (!haveTlsSlot && !tlsWaitLogged)
        {
          Serial.printf("[GW %lu] MQTT connect waiting: Discord TLS in progress\n", millis());
          tlsWaitLogged = true;
        }
      }
      if (haveTlsSlot)
      {
        tlsWaitLogged = false;
        // Wi-Fi may have disconnected while waiting for Discord's TLS mutex.
        if (WiFi.status() != WL_CONNECTED)
        {
          xSemaphoreGive(tlsMutex);
          vTaskDelay(pdMS_TO_TICKS(100));
          continue;
        }
        tlsClient.stop(); // Every retry starts with a fresh TLS socket.
        configureGatewayTls(); // Reattach the bundle after stop() on Core 3.x.
        Serial.printf("[GW %lu] Connecting MQTT/TLS %s:%d (free_heap=%lu)...\n",
                      millis(), brokerHost, BLYNK_MQTT_PORT, (unsigned long)ESP.getFreeHeap());
        // DNS + TCP connect + a 15 s handshake can outlast the 15 s task watchdog,
        // so take this task off the watchdog only for the bounded connect call.
        esp_task_wdt_delete(nullptr);
        uint32_t phaseStart = millis();
        Serial.printf("[GW %lu] PHASE TLS begin host=%s port=%d wifi=%d rssi=%d\n",
                      phaseStart, brokerHost, BLYNK_MQTT_PORT,
                      (int)WiFi.status(), (int)WiFi.RSSI());
        bool tlsReady = tlsClient.connect(brokerHost, BLYNK_MQTT_PORT, 10000) == 1;
        Serial.printf("[GW %lu] PHASE TLS %s elapsed=%lu ms wifi=%d heap=%lu\n",
                      millis(), tlsReady ? "OK" : "FAIL", millis() - phaseStart,
                      (int)WiFi.status(), (unsigned long)ESP.getFreeHeap());
        bool ok = false;
        if (tlsReady && WiFi.status() == WL_CONNECTED)
        {
          // PubSubClient reuses this connected Client; this measures MQTT separately.
          phaseStart = millis();
          Serial.printf("[GW %lu] PHASE MQTT begin (CONNACK wait=15 s)\n", phaseStart);
          ok = mqttClient.connect("fridge-gateway", "device", BLYNK_AUTH_TOKEN);
          Serial.printf("[GW %lu] PHASE MQTT %s rc=%d elapsed=%lu ms wifi=%d\n",
                        millis(), ok ? "OK" : "FAIL", mqttClient.state(),
                        millis() - phaseStart, (int)WiFi.status());
        }
        esp_task_wdt_add(nullptr);
        esp_task_wdt_reset();
        xSemaphoreGive(tlsMutex);
        if (ok)
        {
          Serial.printf("[GW %lu] MQTT/TLS connected!\n", millis());
          mqttClient.subscribe("downlink/#");
          JsonDocument info;
          info["tmpl"] = BLYNK_TEMPLATE_ID;
          info["ver"] = FW_VERSION;
          info["rxbuff"] = MQTT_BUFFER_SIZE;
          serializeJson(info, pubBuf, sizeof(pubBuf));
          mqttClient.publish("info/mcu", pubBuf);
          backoffMs = MQTT_BACKOFF_MIN_MS;
          sfFlushedSession = 0;
        }
        else
        {
          int rc = tlsReady ? mqttClient.state() : -2;
          const char *hint = "check broker response";
          switch (rc)
          {
          case -4:
            hint = "MQTT response timeout";
            break;
          case -3:
            hint = "connection lost";
            break;
          case -2:
            hint = "DNS/TCP/TLS connection failed";
            break;
          case -1:
            hint = "disconnected";
            break;
          case 1:
            hint = "unsupported MQTT protocol";
            break;
          case 2:
            hint = "client ID rejected";
            break;
          case 3:
            hint = "broker unavailable";
            break;
          case 4:
            hint = "credentials rejected; check device Auth Token";
            break;
          case 5:
            hint = "not authorized; check device Auth Token";
            break;
          }
          Serial.printf("[GW %lu] MQTT connect failed rc=%d (%s), retry in %lu ms\n",
                        millis(), rc, hint, (unsigned long)backoffMs);
          char tlsError[160] = {};
          int tlsCode = tlsClient.lastError(tlsError, sizeof(tlsError));
          if (tlsCode != 0)
          {
            Serial.printf("[GW %lu] TLS error=%d: %s\n", millis(), tlsCode, tlsError);
          }
          tlsClient.stop();
          nextReconnectMs = millis() + backoffMs;
          backoffMs = (backoffMs * 2 <= MQTT_BACKOFF_MAX_MS) ? (backoffMs * 2) : MQTT_BACKOFF_MAX_MS;
        }
      }

      // Buffer snapshot while MQTT is down
      if (now - lastShadowPubMs >= PUBLISH_INTERVAL_MS)
      {
        lastShadowPubMs = now;
        SfSnapshot snap;
        buildShadowPayload(pubBuf, sizeof(pubBuf), &snap);
        sfPush(snap);
      }
      vTaskDelay(pdMS_TO_TICKS(50));
      continue;
    }

    // 3) Process MQTT loop
    mqttClient.loop();
    if (redirectPending)
    {
      redirectPending = false;
      mqttClient.disconnect();
      mqttClient.setServer(brokerHost, BLYNK_MQTT_PORT);
      nextReconnectMs = 0;
      continue;
    }

    // 4) Flush queued immediate events (@msg/fridge/event)
    FridgeEventItem evItem;
    while (xQueueReceive(eventQueue, &evItem, 0) == pdTRUE)
    {
      bool pubOk = mqttClient.publish(TOPIC_EVENT, evItem.json);
      JsonDocument event;
      if (!deserializeJson(event, evItem.json) && strcmp(event["ev"] | "", "alert") == 0)
      {
        char eventTopic[64];
        snprintf(eventTopic, sizeof(eventTopic), "event/%s", event["code"] | "alert");
        for (char *c = eventTopic; *c; ++c)
          *c = (char)tolower((unsigned char)*c);
        mqttClient.publish(eventTopic, event["msg"] | "Fridge alert");
      }
      Serial.printf("[GW %lu] EVENT -> PUB %s %s\n",
                    millis(), TOPIC_EVENT, pubOk ? "ok" : "FAIL");
    }

    // 5) Publish live shadow periodically or immediately on door event / alert
    bool immReq = false;
    if (xSemaphoreTake(stateMutex, pdMS_TO_TICKS(10)) == pdTRUE)
    {
      immReq = gState.immediateShadowReq;
      if (immReq)
      {
        gState.immediateShadowReq = false;
      }
      xSemaphoreGive(stateMutex);
    }

    if (immReq || (now - lastShadowPubMs >= PUBLISH_INTERVAL_MS))
    {
      lastShadowPubMs = now;
      SfSnapshot snap;
      size_t len = buildShadowPayload(pubBuf, sizeof(pubBuf), &snap);
      if (len > 0)
      {
        bool pubOk = mqttClient.publish(TOPIC_SHADOW_UPDATE, pubBuf);
#if BLYNK_PUBLISH_NATIVE_DATASTREAMS
        JsonDocument batch;
        if (!deserializeJson(batch, pubBuf))
        {
          JsonObject values = batch["data"].as<JsonObject>();
          JsonDocument valid;
          for (JsonPair field : values)
          {
            if (!field.value().isNull())
              valid[field.key().c_str()] = field.value();
          }
          serializeJson(valid, pubBuf, sizeof(pubBuf));
          mqttClient.publish("batch_ds", pubBuf);
        }
#endif
        if (pubOk)
        {
          Serial.printf("[GW %lu] PUB shadow ok seq_a=%u seq_b=%u bytes=%u\n",
                        millis(), snap.seqA, snap.seqB, (unsigned)len);
        }
        else
        {
          Serial.printf("[GW %lu] PUB shadow FAIL -> buffering\n", millis());
          sfPush(snap);
        }
      }
    }

    // 6) Store-and-forward replay flush (max 5 msg/s = 200 ms interval)
    const uint32_t flushPeriodMs = 1000UL / SF_FLUSH_RATE_HZ;
    if (sfCount > 0 && (now - lastSfFlushMs >= flushPeriodMs))
    {
      lastSfFlushMs = now;
      SfSnapshot replaySnap;
      if (sfPop(replaySnap))
      {
        char replay[MQTT_BUFFER_SIZE];
        buildReplayPayload(replaySnap, replay, sizeof(replay));
        JsonDocument history;
        JsonArray point = history.to<JsonArray>().add<JsonArray>();
        point.add(replaySnap.ts);
        point.add(replay);
        size_t rLen = replaySnap.ts ? serializeJson(history, pubBuf, sizeof(pubBuf)) : 0;
        if (rLen == 0 || mqttClient.publish(TOPIC_REPLAY, pubBuf))
        {
          sfFlushedSession++;
          Serial.printf("[GW %lu] SF flush n=%lu left=%u\n",
                        millis(), (unsigned long)sfFlushedSession, sfCount);
        }
        else
        {
          // Re-push on publish failure
          sfPush(replaySnap);
        }
      }
    }

    vTaskDelay(pdMS_TO_TICKS(20));
  }
}
