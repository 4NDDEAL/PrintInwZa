#pragma once

// =============================================================================
// Secrets Template — Copy to "secrets.h" in the same folder and fill real values.
// NEVER commit secrets.h! (.gitignore blocks **/secrets.h)
// =============================================================================

#define WIFI_SSID           "YOUR_HOTSPOT_SSID"
#define WIFI_PASS           "YOUR_HOTSPOT_PASSWORD"

// Blynk Console -> Device -> Device Info
#define BLYNK_TEMPLATE_ID  "YOUR_BLYNK_TEMPLATE_ID"
#define BLYNK_AUTH_TOKEN   "YOUR_BLYNK_AUTH_TOKEN"

// Discord Webhook URL (Channel Settings -> Integrations -> Webhooks)
#define DISCORD_WEBHOOK_URL "https://discord.com/api/webhooks/REPLACE_ME"

// ArduinoOTA Password
#define OTA_PASSWORD        "change-me-ota-pass"

// Blynk uses the ESP32 built-in CA certificate bundle.

// Optional Root CA for discord.com if DISCORD_TLS_INSECURE is set to 0 in config.h
static const char DISCORD_ROOT_CA[] PROGMEM = R"EOF(
-----BEGIN CERTIFICATE-----
REPLACE_WITH_DISCORD_ROOT_CA_PEM_IF_USED
-----END CERTIFICATE-----
)EOF";
