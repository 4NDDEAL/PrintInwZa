import type {
  FridgeEvent,
  FridgeShadow,
  LatencyStats,
  OverallStatusResult,
  RecordedSample,
} from '../types/fridge';

export const STALE_SHADOW_THRESHOLD_MS = 15_000;
export const NODE_OFFLINE_AGE_S = 30;
export const FOOD_TEMP_WARN_MIN_C = 6;
export const FOOD_TEMP_ALERT_C = 13; // Must match TEMP_HIGH_C in firmware/gateway/config.h

/**
 * Single source of truth for overall fridge status per 08_PROMPT_WEB_DASHBOARD.md:
 * - NO DATA: shadow missing or no update for > 15 s
 * - ALERT:   alert non-empty, or t_food > FOOD_TEMP_ALERT_C (13 C), or any node age > 30 s
 * - WARNING: door open, or t_food in [6, 13] C
 * - OK:      otherwise
 */
export function deriveStatus(
  shadow: FridgeShadow | null,
  nowMs: number = Date.now(),
  lastReceivedMs: number | null = shadow ? shadow.ts : null,
): OverallStatusResult {
  if (!shadow) {
    return {
      state: 'NO DATA',
      headlineTh: 'ยังไม่ได้รับข้อมูล',
      headlineEn: 'NO DATA',
      reasonTh: 'กำลังรอข้อมูลล่าสุดจาก Gateway ESP32',
    };
  }

  if (
    lastReceivedMs !== null &&
    nowMs - lastReceivedMs > STALE_SHADOW_THRESHOLD_MS
  ) {
    const staleSeconds = Math.floor((nowMs - lastReceivedMs) / 1000);
    return {
      state: 'NO DATA',
      headlineTh: 'สัญญาณขาดหาย',
      headlineEn: 'NO DATA',
      reasonTh: `ไม่ได้รับข้อมูลใหม่มา ${staleSeconds} วินาที`,
    };
  }

  const alertText = shadow.alert.trim();
  const hasAlert = alertText.length > 0;
  const highFoodTemp =
    shadow.t_food !== null &&
    Number.isFinite(shadow.t_food) &&
    shadow.t_food > FOOD_TEMP_ALERT_C;
  const nodeAOffline = shadow.age_a_s > NODE_OFFLINE_AGE_S;
  const nodeBOffline = shadow.age_b_s > NODE_OFFLINE_AGE_S;

  if (hasAlert || highFoodTemp || nodeAOffline || nodeBOffline) {
    const reasons: string[] = [];
    if (hasAlert) reasons.push(`แจ้งเตือน: ${alertText}`);
    if (highFoodTemp && shadow.t_food !== null) {
      reasons.push(`อุณหภูมิอาหาร ${shadow.t_food.toFixed(1)}°C เกิน ${FOOD_TEMP_ALERT_C.toFixed(1)}°C`);
    }
    if (nodeAOffline) reasons.push(`Node A ขาดการติดต่อ ${shadow.age_a_s} วิ`);
    if (nodeBOffline) reasons.push(`Node B ขาดการติดต่อ ${shadow.age_b_s} วิ`);

    return {
      state: 'ALERT',
      headlineTh: 'ผิดปกติ ต้องตรวจสอบทันที',
      headlineEn: 'ALERT',
      reasonTh: reasons.join(' · '),
    };
  }

  const doorOpen = shadow.door === 1;
  const warmFoodTemp =
    shadow.t_food !== null &&
    Number.isFinite(shadow.t_food) &&
    shadow.t_food >= FOOD_TEMP_WARN_MIN_C &&
    shadow.t_food <= FOOD_TEMP_ALERT_C;

  if (doorOpen || warmFoodTemp) {
    const reasons: string[] = [];
    if (doorOpen) {
      reasons.push(`ประตูเปิดอยู่ ${formatCompactDuration(shadow.door_open_s)}`);
    }
    if (warmFoodTemp && shadow.t_food !== null) {
      reasons.push(`อุณหภูมิอาหารเริ่มอุ่น (${shadow.t_food.toFixed(1)}°C)`);
    }

    return {
      state: 'WARNING',
      headlineTh: doorOpen
        ? `ประตูเปิดอยู่ ${formatCompactDuration(shadow.door_open_s)}`
        : 'อุณหภูมิเริ่มสูงกว่าปกติ',
      headlineEn: 'WARNING',
      reasonTh: reasons.join(' · '),
    };
  }

  return {
    state: 'OK',
    headlineTh: 'ตู้เย็นทำงานปกติ',
    headlineEn: 'OK',
    reasonTh: 'อุณหภูมิอาหารอยู่ในเกณฑ์ปลอดภัย และโหนดทั้งหมดออนไลน์',
  };
}

export function formatCompactDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;

  if (hours > 0) {
    return `${hours} ชม. ${mins} น.`;
  }
  if (mins > 0) {
    return `${mins}:${secs.toString().padStart(2, '0')} นาที`;
  }
  return `${secs} วิ`;
}

export function formatUptime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m ${safe % 60}s`;
}

export function formatClockTime(epochMs: number): string {
  if (!epochMs || !Number.isFinite(epochMs)) return '--:--:--';
  return new Date(epochMs).toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatTemp(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value.toFixed(1);
}

/**
 * Computes end-to-end latency = receivedAtMs - ts (if ts > 0 and plausible).
 */
export function computeSampleLatencyMs(
  ts: number,
  receivedAtMs: number,
): number | null {
  if (!ts || !Number.isFinite(ts) || ts < 1_000_000_000_000) return null;
  const diff = receivedAtMs - ts;
  // Clamp extreme negative clock skews gracefully rather than dropping valid samples,
  // while rejecting clearly invalid future timestamps (> 60 s ahead).
  if (diff < -60_000) return null;
  return Math.max(0, Math.round(diff));
}

export function computeLatencyStats(samples: RecordedSample[]): LatencyStats {
  const valid = samples
    .map((s) => s.latencyMs)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  if (valid.length === 0) {
    return {
      lastMs: null,
      meanMs: null,
      minMs: null,
      maxMs: null,
      samples: 0,
    };
  }

  let sum = 0;
  let min = valid[0];
  let max = valid[0];
  for (const val of valid) {
    sum += val;
    if (val < min) min = val;
    if (val > max) max = val;
  }

  return {
    lastMs: valid[valid.length - 1],
    meanMs: Math.round(sum / valid.length),
    minMs: min,
    maxMs: max,
    samples: valid.length,
  };
}

const CSV_COLUMNS = [
  'received_iso',
  'ts',
  'latency_ms',
  't_air',
  't_food',
  'light',
  'door',
  'door_open_s',
  'vib',
  'comp',
  'fan',
  'room_t',
  'room_h',
  'pir',
  'pred_recovery_s',
  'anomaly',
  'alert',
  'seq_a',
  'seq_b',
  'age_a_s',
  'age_b_s',
  'tx_fail_a',
  'tx_fail_b',
  'pdr_a',
  'pdr_b',
  'buf',
  'rssi',
  'uptime_s',
  'fw',
  'ntp_ok',
  'ntp_age_s',
  'wifi_drops',
] as const;

function escapeCsvCell(value: string | number | null): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvContent(samples: RecordedSample[]): string {
  const header = CSV_COLUMNS.join(',');
  const rows = samples.map(({ receivedAtMs, latencyMs, shadow }) => {
    const record: Record<(typeof CSV_COLUMNS)[number], string | number | null> = {
      received_iso: new Date(receivedAtMs).toISOString(),
      ts: shadow.ts,
      latency_ms: latencyMs,
      t_air: shadow.t_air,
      t_food: shadow.t_food,
      light: shadow.light,
      door: shadow.door,
      door_open_s: shadow.door_open_s,
      vib: shadow.vib,
      comp: shadow.comp,
      fan: shadow.fan,
      room_t: shadow.room_t,
      room_h: shadow.room_h,
      pir: shadow.pir,
      pred_recovery_s: shadow.pred_recovery_s,
      anomaly: shadow.anomaly,
      alert: shadow.alert,
      seq_a: shadow.seq_a,
      seq_b: shadow.seq_b,
      age_a_s: shadow.age_a_s,
      age_b_s: shadow.age_b_s,
      tx_fail_a: shadow.tx_fail_a,
      tx_fail_b: shadow.tx_fail_b,
      pdr_a: shadow.pdr_a,
      pdr_b: shadow.pdr_b,
      buf: shadow.buf,
      rssi: shadow.rssi,
      uptime_s: shadow.uptime_s,
      fw: shadow.fw,
      ntp_ok: shadow.ntp_ok ?? null,
      ntp_age_s: shadow.ntp_age_s ?? null,
      wifi_drops: shadow.wifi_drops ?? null,
    };
    return CSV_COLUMNS.map((col) => escapeCsvCell(record[col])).join(',');
  });

  return [header, ...rows].join('\n');
}

const EVENT_CSV_COLUMNS = ['time_iso', 'ts', 'ev', 'code', 'node', 'seq', 'fan', 'duration_s', 'msg'] as const;

/** Events are stored newest-first; the CSV is written oldest-first. */
export function buildEventsCsvContent(events: FridgeEvent[]): string {
  const rows = [...events]
    .sort((a, b) => a.ts - b.ts)
    .map((e) => {
      const record: Record<(typeof EVENT_CSV_COLUMNS)[number], string | number | null> = {
        time_iso: Number.isFinite(e.ts) && e.ts > 0 ? new Date(e.ts).toISOString() : null,
        ts: e.ts,
        ev: e.ev,
        code: e.code ?? null,
        node: e.node ?? null,
        seq: e.seq ?? null,
        fan: e.fan ?? null,
        duration_s: e.duration_s ?? null,
        msg: e.msg ?? null,
      };
      return EVENT_CSV_COLUMNS.map((col) => escapeCsvCell(record[col])).join(',');
    });
  return [EVENT_CSV_COLUMNS.join(','), ...rows].join('\n');
}
