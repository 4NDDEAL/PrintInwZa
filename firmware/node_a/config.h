#pragma once
#include <stdint.h>

// =============================================================================
// Node A Configuration — Smart Fridge Guard
// =============================================================================

// --- Serial ---
#define SERIAL_BAUD               115200  // Serial monitor baud rate

// --- Pin Map (Contract §6) ---
// NOTE: ESP-NOW uses the Wi-Fi radio, so ADC2 pins DO NOT WORK.
//       Analog sensors (LDR) MUST be on ADC1 (GPIO32-39).
#define PIN_ONEWIRE               27      // (was GPIO4) DS18B20 x2 on one OneWire bus (4.7k pull-up to 3.3V)
#define PIN_LDR                   34      // LDR module AO (ADC1, input-only)
#define PIN_FAN                   25      // 5V fan via NPN transistor (GPIO25 -> 1k -> base)
#define PIN_LED                   2       // On-board status LED

// --- Wi-Fi / ESP-NOW Discovery (Contract §4) ---
// Replace GATEWAY_MAC with your Gateway's STA MAC address printed at Gateway boot.
// Example: {0x24, 0x6F, 0x28, 0xAB, 0xCD, 0xEF}
#define GATEWAY_MAC               {0x38, 0x3E, 0x51, 0x47, 0xF1, 0xB0}

// Hotspot SSID used ONLY to discover which Wi-Fi channel the Gateway is on (no password needed).
#define WIFI_SSID                 "dontAskAnything"
#define DEFAULT_WIFI_CHANNEL      1       // Fallback channel if SSID not found during scan
#define CHANNEL_RESCAN_TIMEOUT_MS 10000UL // Rescan Wi-Fi channel if no ACK received for 10 s

// --- Timing & Intervals (Contract §5) ---
#define NODE_A_SEND_INTERVAL_MS   2000UL  // Periodic NodeAData send interval
#define DS18B20_CONV_TIME_MS      750UL   // 12-bit DS18B20 conversion wait time (non-blocking)
#define TEMP_POLL_INTERVAL_MS     2000UL  // How often to start a DS18B20 conversion cycle
#define LDR_SAMPLE_INTERVAL_MS    100UL   // How often to sample LDR for fast door-light detection
#define STATS_INTERVAL_MS         30000UL // Print tx_ok/tx_fail/retries summary interval

// --- ESP-NOW ACK & Retry (Contract §4) ---
#define ACK_TIMEOUT_MS            150UL   // Wait 150 ms for application-level ACK
#define MAX_TX_RETRIES            3       // Up to 3 retries (4 total attempts)
// Backoff delays in ms for retry 1, 2, 3 (used in node_a.ino): {150, 300, 600}
#define RETRY_BACKOFF_1_MS        150UL
#define RETRY_BACKOFF_2_MS        300UL
#define RETRY_BACKOFF_3_MS        600UL

// --- DS18B20 Sensor Addresses ---
// Leave all-zero during initial bring-up to fall back to bus index 0 = air, 1 = food.
// Boot log prints the detected 8-byte ROM addresses; copy them here once identified.
#define DS_ADDR_AIR  {0x28, 0xA2, 0x3C, 0x01, 0x00, 0x00, 0x00, 0x06}  // 28A23C0100000006
#define DS_ADDR_FOOD {0x28, 0xC6, 0x28, 0x26, 0x00, 0x00, 0x00, 0x8C}  // 28C628260000008C

// --- LDR (Fridge Lamp) Calibration ---
// Many 3-pin/4-pin LDR modules output LOWER voltage when bright (LDR to GND, pull-up to VCC).
// Others output HIGHER voltage when bright (LDR to VCC, pull-down to GND).
// Set LDR_INVERT to 1 if raw ADC goes DOWN when you shine a light on the LDR,
// or 0 if raw ADC goes UP when bright. After inversion, higher value = brighter.
#define LDR_INVERT                1
#define LDR_SAMPLES               8       // Number of ADC readings averaged per sample
#define LDR_ON_THRESHOLD          2200    // Brightness >= ON threshold -> light_on = 1
#define LDR_OFF_THRESHOLD         1800    // Brightness <= OFF threshold -> light_on = 0 (hysteresis)
#define CAL_PRINT_INTERVAL_MS     500UL   // Print rate when serial key 'c' enables CALIBRATE mode

// --- Fan Actuator Safety Failsafes ---
#define FAN_MAX_ON_S              300UL   // Hard failsafe: max continuous fan run (s); matches Gateway FAN_MAX_RUN_S
#define FAN_LOCAL_TEST_S          30UL    // Duration when toggled locally via serial key 'f' (s)

// --- Debug ---
#define DEBUG_VERBOSE             0       // Set 1 for extra diagnostic logs
