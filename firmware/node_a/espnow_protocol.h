#pragma once
#include <stdint.h>

#define PROTO_VER 1

enum MsgType : uint8_t {
  MSG_NODE_A_DATA = 1,   // A -> GW, periodic + on light change
  MSG_NODE_B_DATA = 2,   // B -> GW, periodic
  MSG_DOOR_EVENT  = 3,   // B -> GW, immediately on debounced reed change
  MSG_FAN_CMD     = 4,   // GW -> A
  MSG_ACK         = 5    // receiver -> sender (application-level ACK)
};

enum NodeId : uint8_t { NODE_GW = 0, NODE_A = 1, NODE_B = 2 };

typedef struct __attribute__((packed)) {
  uint8_t  ver;      // PROTO_VER
  uint8_t  type;     // MsgType
  uint8_t  node;     // NodeId of SENDER
  uint8_t  flags;    // bit0 = is_retry
  uint16_t seq;      // per-sender, increments per NEW message (not per retry)
  uint32_t ms;       // sender millis() when message was created
} MsgHeader;         // 10 bytes

typedef struct __attribute__((packed)) {
  MsgHeader h;
  float    t_air_c;     // DS18B20 in air; NAN if sensor missing (-127 -> NAN)
  float    t_food_c;    // DS18B20 in water glass (food proxy); NAN if missing
  uint16_t ldr_raw;     // 0..4095 (ADC1 pin)
  uint8_t  light_on;    // 1 = fridge lamp on => door open (hysteresis applied)
  uint8_t  fan_on;      // actual fan output state
} NodeAData;

typedef struct __attribute__((packed)) {
  MsgHeader h;
  float    vib_rms_g;   // RMS of accel magnitude minus its mean over the window, in g
  uint8_t  comp_on;     // 1 = compressor running (threshold + hysteresis + N windows)
  uint8_t  door_open;   // current debounced reed state
  uint32_t door_open_ms;// how long the door has been open now (0 if closed)
  uint16_t door_events; // counter of debounced changes since boot
} NodeBData;

typedef struct __attribute__((packed)) {
  MsgHeader h;
  uint8_t  door_open;   // new state
  uint32_t edge_ms;     // millis() at the ISR edge
  uint32_t last_open_duration_ms; // filled when door CLOSES, else 0
} DoorEvent;

typedef struct __attribute__((packed)) {
  MsgHeader h;
  uint8_t  fan_on;      // 0/1
  uint16_t duration_s;  // auto-off failsafe; 0 = until next command
  uint8_t  reason;      // 0 manual, 1 rule, 2 ai (phase2), 3 random-training
} FanCmd;

typedef struct __attribute__((packed)) {
  MsgHeader h;
  uint8_t  acked_type;
  uint16_t acked_seq;
} AckMsg;
