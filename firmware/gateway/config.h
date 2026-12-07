#pragma once
#include <stdint.h>

// =============================================================================
// Gateway Configuration — Smart Fridge Guard
// =============================================================================

// --- Firmware Info ---
#define FW_VERSION                "gw-0.1.0"
#define SERIAL_BAUD               115200

// --- Pin Map (Contract §6) ---
#define PIN_DHT22                 4       // DHT22 room temp & humidity (10k pull-up to 3.3V)
#define DHT_TYPE                  DHT22   // Adafruit DHT sensor type
#define PIN_PIR                   27      // HC-SR501 PIR sensor OUT (3.3V logic)
#define PIN_LED                   2       // On-board status LED

// --- Scalability (Contract §11) ---
// NodeId enum: 0=GW, 1=NODE_A, 2=NODE_B -> MAX_NODES = 3 (expandable without code rewrite)
#define MAX_NODES                 3

// --- Sensor & Publish Timing (Contract §5) ---
#define DHT_INTERVAL_MS           2500UL  // DHT22 minimum safe read interval (~2.5 s)
#define PIR_INTERVAL_MS           200UL   // PIR level polling interval
#define LOGIC_INTERVAL_MS         500UL   // Alert rule & derived-metrics evaluation period
#define PUBLISH_INTERVAL_MS       3000UL  // Blynk telemetry publish interval (ms)
#define HEALTH_LOG_INTERVAL_MS    60000UL // Free heap + stack high-water mark log interval

// --- Alert Rules (Contract §8) ---
// NOTE: Change DOOR_OPEN_ALERT_S to 15 during the checkpoint video demo!
#define DOOR_OPEN_ALERT_S         15UL    // Alert if door open > 15 s (default prod: 60 s)
#define COMP_OFF_ALERT_MIN        45UL    // Alert if compressor off > 45 min while door closed
#define COMP_OFF_ALERT_ENABLED    0       // 0 = COMPRESSOR_STOPPED alert off (empty fridge barely vibrates; comp state still reported)
#define TEMP_HIGH_C               13.0f   // Food temperature alert threshold (deg C) (was 8.0; raised for demo)
#define TEMP_HIGH_ALERT_MIN       5UL     // Alert if t_food > TEMP_HIGH_C for > 5 min
#define NODE_OFFLINE_S            30UL    // Alert if no packet from a node for > 30 s

// --- Phase 1 & Phase 2 Fan Control Modes ---
#define FAN_MODE_RULE             1       // Phase 1 fixed rule on door close
#define FAN_MODE_AI               2       // Phase 2 on-device AI model (ai_models.h)
#define FAN_MODE_TRAIN            3       // Random-training mode (50/50 fan ON/OFF + episode logger)
#define FAN_CTRL_MODE_DEFAULT     FAN_MODE_AI

#define FAN_RULE_ON_DOOR_CLOSE    1       // 1 = pulse fan briefly after door closes (measures latency)
#define FAN_RULE_MIN_OPEN_MS      3000UL  // Minimum door-open duration to trigger post-close fan
#define FAN_RULE_TEMP_C           15.0f   // Also trigger rule/AI fan if t_air >= 15.0 C (was 6.0; raised for demo)
#define FAN_RULE_DURATION_S       30      // Auto-off duration (s) for rule-triggered fan
#define FAN_CLI_DURATION_S        30      // Auto-off duration (s) for serial 'f' test toggle
// Power safety: the 5 V fan must never run continuously longer than this, whatever the source
// (rule, AI, Blynk/web, CLI). Repeated ON commands cannot extend a run past the cap, and after a
// capped run the fan stays off for FAN_COOLDOWN_S before it may start again.
#define FAN_MAX_RUN_S             300     // 5 min
#define FAN_COOLDOWN_S            60      // Rest time after a run hit FAN_MAX_RUN_S

// --- Phase 2 AI & Training Parameters ---
#define AI_TARGET_RECOVERY_AIR_C  5.5f    // t_air threshold considered "recovered" (deg C)
#define AI_RECOVERY_TIMEOUT_S     600UL   // Max tracking window for one recovery episode (s)
#define AI_FAN_MIN_GAIN_S         6.0f    // Min counterfactual speedup (s) for AI fan trigger
#define AI_FAN_MIN_DUR_S          15      // Min AI fan pulse duration (s)
#define AI_FAN_MAX_DUR_S          60      // Max AI fan pulse duration (s)
#define AI_FAN_COOLDOWN_MS        45000UL // Min cooldown between autonomous AI fan triggers (ms)
#define AI_TRAIN_MIN_DUR_S        15      // Min random fan duration during FAN_MODE_TRAIN (s)
#define AI_TRAIN_MAX_DUR_S        60      // Max random fan duration during FAN_MODE_TRAIN (s)

// --- ESP-NOW FanCmd ACK/Retry (Contract §4) ---
#define ACK_TIMEOUT_MS            150UL
#define MAX_TX_RETRIES            3
#define RETRY_BACKOFF_1_MS        150UL
#define RETRY_BACKOFF_2_MS        300UL
#define RETRY_BACKOFF_3_MS        600UL

// --- MQTT / TLS / Blynk Cloud (Contract §7 & §9) ---
#define BLYNK_MQTT_HOST           "sgp1.blynk.cloud" // Device's region; avoids GeoDNS redirect
#define BLYNK_MQTT_PORT          8883    // MQTT over TLS
#define BLYNK_PUBLISH_NATIVE_DATASTREAMS 0 // Template currently uses V0-V5; enable after creating V6-V32
#define MQTT_BUFFER_SIZE          1024    // PubSubClient packet buffer size
#define MQTT_KEEPALIVE_S          45
#define MQTT_BACKOFF_MIN_MS       1000UL  // Initial reconnect backoff
#define MQTT_BACKOFF_MAX_MS       30000UL // Max reconnect backoff (exponential)
#define MQTT_TLS_HANDSHAKE_TIMEOUT_S 15   // RSA-4096 chain verify over a phone hotspot can exceed 5 s
#define TLS_MUTEX_WAIT_MS         1000UL  // mqttTask waits this long for Discord to release the TLS slot
#define NET_DIAG_TCP_TIMEOUT_MS   4000    // Per-probe TCP connect timeout for NETDIAG
#define NET_DIAG_INTERVAL_MS      60000UL // Repeat NETDIAG while the clock is unsynced
#define TOPIC_SHADOW_UPDATE       "ds/shadow"
#define TOPIC_EVENT               "ds/event"
#define TOPIC_CMD                 "downlink/ds/command"
#define TOPIC_REPLAY              "ds/replay/timestamped_batch"

// Set to 1 ONLY for initial bring-up without Root CA; prints loud warning every 60 s!
#define ALLOW_INSECURE_TLS        0

// --- Store-and-Forward Ring Buffer (E4) ---
#define SF_CAPACITY               300     // RAM snapshots (~8 KB); TODO(phase2): LittleFS persistence
#define SF_FLUSH_RATE_HZ          5       // Max 5 messages/sec on reconnect (200 ms spacing)

// --- Discord Notifications ---
#define DISCORD_MIN_INTERVAL_MS   5000UL  // Rate limit: >= 5 s between Discord posts
#define DISCORD_MAX_RETRIES       3       // Retry failed HTTPS webhook POSTs
#define DISCORD_TLS_INSECURE      1       // Set 0 if you supply DISCORD_ROOT_CA in secrets.h

// --- OTA Updates (E6) ---
#define ENABLE_OTA                1       // 1 = enable ArduinoOTA ("fridge-gw")
#define OTA_HOSTNAME              "fridge-gw"

// --- NTP Time Sync ---
#define NTP_GMT_OFFSET_S          (7 * 3600)  // Asia/Bangkok UTC+7
#define NTP_DAYLIGHT_OFFSET_S     0
#define NTP_SERVER_1              "time.google.com"
#define NTP_SERVER_2              "pool.ntp.org"
#define NTP_SERVER_3              "time.windows.com"
#define NTP_RETRY_INTERVAL_MS     30000UL
#define NTP_STATUS_INTERVAL_MS    10000UL
#define HTTP_TIME_URL             "http://www.google.com/generate_204"
#define HTTP_TIME_FALLBACK_DELAY_MS 15000UL // Try TCP/80 if NTP/UDP has not synced
#define HTTP_TIME_RETRY_MS        30000UL
#define HTTP_TIME_TIMEOUT_MS      2000

// --- Hardware Watchdog (E1 / Robustness) ---
#define WDT_TIMEOUT_S             15      // Task watchdog timeout in seconds
