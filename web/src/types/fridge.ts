export type BinaryFlag = 0 | 1;

/**
 * Canonical shadow payload published by Gateway ESP32 to Blynk
 * (@shadow/data/update) per 01_CONTRACT.md section 7.
 */
export interface FridgeShadow {
  t_air: number | null;
  t_food: number | null;
  light: BinaryFlag;
  door: BinaryFlag;
  door_open_s: number;
  vib: number | null;
  comp: BinaryFlag;
  fan: BinaryFlag;
  room_t: number | null;
  room_h: number | null;
  pir: BinaryFlag;
  pred_recovery_s: number; // -1 => Phase 2 AI model not deployed yet
  anomaly: number;
  alert: string;
  seq_a: number;
  seq_b: number;
  age_a_s: number;
  age_b_s: number;
  tx_fail_a: number;
  tx_fail_b: number;
  pdr_a: number;
  pdr_b: number;
  buf: number;
  rssi: number;
  uptime_s: number;
  fw: string;
  ts: number; // epoch ms from NTP (0 if unsynced)
  ntp_ok?: BinaryFlag; // a real SNTP sync has occurred since boot
  ntp_age_s?: number; // absent until the first SNTP sync
  wifi_drops?: number;
}

export type FridgeEventType =
  | 'door_open'
  | 'door_close'
  | 'alert'
  | 'fan_cmd'
  | 'system';

export interface FridgeEvent {
  id: string;
  ev: FridgeEventType;
  node?: string;
  seq?: number;
  code?: string;
  msg?: string;
  duration_s?: number;
  fan?: BinaryFlag;
  ts: number;
}

export interface FanCommand {
  fan: BinaryFlag;
  duration_s: number;
}

export type ConnectionState =
  | 'mock'
  | 'connecting'
  | 'live'
  | 'stale'
  | 'reconnecting'
  | 'disconnected'
  | 'error';

export type OverallState = 'OK' | 'WARNING' | 'ALERT' | 'NO DATA';

export interface OverallStatusResult {
  state: OverallState;
  headlineTh: string;
  headlineEn: string;
  reasonTh: string;
}

export type HistoryRange = '1h' | '6h' | '24h';

export interface HistoryPoint {
  ts: number;
  t_food: number | null;
  t_air: number | null;
  door: BinaryFlag;
  comp: BinaryFlag;
}

export interface DoorInterval {
  startTs: number;
  endTs: number;
}

export interface HistoryResult {
  points: HistoryPoint[];
  doorIntervals: DoorInterval[];
  source: 'mock' | 'blynk' | 'session';
  note?: string;
}

export interface LatencyStats {
  lastMs: number | null;
  meanMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  samples: number;
}

export interface RecordedSample {
  receivedAtMs: number;
  latencyMs: number | null;
  shadow: FridgeShadow;
}
