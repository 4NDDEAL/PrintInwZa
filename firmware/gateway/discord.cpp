#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

#include "config.h"
#include "secrets_loader.h"
#include "gateway_types.h"

// -----------------------------------------------------------------------------
// Discord HTTPS Webhook Sender
// -----------------------------------------------------------------------------
static bool postDiscordWebhook(const char *message) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.printf("[GW %lu] Discord skipped: Wi-Fi down\n", millis());
    return false;
  }

  const char *webhookUrl = DISCORD_WEBHOOK_URL;
  if (webhookUrl[0] == '\0' || strstr(webhookUrl, "REPLACE_ME") != nullptr) {
    Serial.printf("[GW %lu] Discord skipped (placeholder URL): %s\n", millis(), message);
    return true;
  }

  // One TLS handshake at a time: Blynk MQTT has higher task priority, so it
  // gets the slot first whenever both are waiting.
  xSemaphoreTake(tlsMutex, portMAX_DELAY);

  // Allocate TLS client on demand so ~40 KB heap is freed when idle
  WiFiClientSecure *client = new WiFiClientSecure();
  if (!client) {
    Serial.printf("[GW %lu] ERR: Discord OOM allocating WiFiClientSecure\n", millis());
    xSemaphoreGive(tlsMutex);
    return false;
  }

#if DISCORD_TLS_INSECURE
  client->setInsecure();
#else
  client->setCACert(DISCORD_ROOT_CA);
#endif

  HTTPClient http;
  http.setTimeout(8000);

  if (!http.begin(*client, DISCORD_WEBHOOK_URL)) {
    Serial.printf("[GW %lu] ERR: HTTPClient begin failed for Discord\n", millis());
    delete client;
    xSemaphoreGive(tlsMutex);
    return false;
  }

  http.addHeader("Content-Type", "application/json");

  JsonDocument doc;
  doc["content"] = message;
  char body[320];
  size_t len = serializeJson(doc, body, sizeof(body));

  int code = http.POST((uint8_t *)body, len);
  http.end();
  delete client;
  xSemaphoreGive(tlsMutex);

  if (code >= 200 && code < 300) {
    Serial.printf("[GW %lu] Discord webhook ok (HTTP %d)\n", millis(), code);
    return true;
  }

  Serial.printf("[GW %lu] WARN: Discord webhook failed (HTTP %d)\n", millis(), code);
  return false;
}

// -----------------------------------------------------------------------------
// Notify Task (Priority 1 — Rate-limited >= 5 s, 3x Retry)
// -----------------------------------------------------------------------------
void notifyTask(void *pvParams) {
  (void)pvParams;
  uint32_t lastPostMs = 0;
  DiscordAlertItem item;

  for (;;) {
    if (xQueueReceive(alertQueue, &item, portMAX_DELAY) == pdTRUE) {
      // Enforce >= 5 s rate limit between Discord posts
      uint32_t now = millis();
      if (lastPostMs > 0 && (now - lastPostMs < DISCORD_MIN_INTERVAL_MS)) {
        uint32_t waitMs = DISCORD_MIN_INTERVAL_MS - (now - lastPostMs);
        vTaskDelay(pdMS_TO_TICKS(waitMs));
      }

      bool sent = false;
      for (int attempt = 1; attempt <= DISCORD_MAX_RETRIES; attempt++) {
        if (postDiscordWebhook(item.message)) {
          sent = true;
          lastPostMs = millis();
          break;
        }
        vTaskDelay(pdMS_TO_TICKS(2000 * attempt));
      }

      if (!sent) {
        Serial.printf("[GW %lu] FAIL: Discord alert [%s] dropped after %d retries\n",
                      millis(), item.code, DISCORD_MAX_RETRIES);
      }
    }
  }
}
