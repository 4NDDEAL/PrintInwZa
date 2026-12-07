#pragma once
#include <stdint.h>

// =============================================================================
// Node B Configuration — Smart Fridge Guard
// =============================================================================

// --- Serial ---
#define SERIAL_BAUD               115200  // Serial monitor baud rate

// --- Pin Map (Contract §6) ---
#define PIN_I2C_SDA               21      // MPU6050 I2C SDA
#define PIN_I2C_SCL               22      // MPU6050 I2C SCL
#define MPU6050_ADDR              0x68    // MPU6050 default I2C address
#define MPU_RETRY_INTERVAL_MS     5000UL // Retry initialization after a missing sensor/read failure
#define I2C_CLOCK_HZ              100000UL
#define I2C_TIMEOUT_MS            25
#define PIN_REED                  27      // Normally-open reed switch (INPUT_PULLUP; LOW = closed)
#define PIN_LED                   2       // On-board status LED

// --- Wi-Fi / ESP-NOW Discovery (Contract §4) ---
// Replace GATEWAY_MAC with your Gateway's STA MAC address printed at Gateway boot.
#define GATEWAY_MAC               {0x38, 0x3E, 0x51, 0x47, 0xF1, 0xB0}
#define WIFI_SSID                 "dontAskAnything"
#define DEFAULT_WIFI_CHANNEL      1       // Fallback channel if SSID not found during scan
#define CHANNEL_RESCAN_TIMEOUT_MS 10000UL // Rescan Wi-Fi channel if no ACK received for 10 s

// --- Door Reed Switch Debounce (Contract §5) ---
#define DOOR_DEBOUNCE_MS          50UL    // Debounce window after ISR edge before re-reading pin

// --- Compressor Vibration Detection (MPU6050) ---
#define VIB_SAMPLE_PERIOD_MS      5       // 5 ms = 200 Hz sampling via vTaskDelayUntil
#define VIB_WINDOW_SAMPLES        200     // 200 samples * 5 ms = 1.0 s window (Contract §5)
#define VIB_ON_THRESHOLD_G        0.015f  // RMS >= ON threshold -> candidate compressor ON
#define VIB_OFF_THRESHOLD_G       0.008f  // RMS <= OFF threshold -> candidate compressor OFF
#define VIB_HYST_WINDOWS          3       // Consecutive windows needed to flip comp_on state
#define VIB_CAL_DURATION_MS       30000UL // 30 s averaging window for '1' (ON) and '0' (OFF) calibration

// --- ESP-NOW ACK & Retry (Contract §4) ---
#define ACK_TIMEOUT_MS            150UL   // Wait 150 ms for application-level ACK
#define MAX_TX_RETRIES            3       // Up to 3 retries (4 total attempts)
#define RETRY_BACKOFF_1_MS        150UL
#define RETRY_BACKOFF_2_MS        300UL
#define RETRY_BACKOFF_3_MS        600UL

// --- FreeRTOS Task Configuration ---
#define DOOR_TASK_PRIO            3       // Highest app task: door edges are time-critical
#define VIB_TASK_PRIO             2       // Periodic 200 Hz MPU6050 sampling + RMS calculation
#define TX_TASK_PRIO              2       // Owns ESP-NOW TX and ACK/retry state machine
#define DOOR_TASK_STACK           4096
#define VIB_TASK_STACK            4096
#define TX_TASK_STACK             4096

// --- Diagnostics ---
#define STATS_INTERVAL_MS         30000UL // Print counters summary every 30 s
#define DEBUG_VERBOSE             0
