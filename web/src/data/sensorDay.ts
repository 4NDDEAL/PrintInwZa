import { RECORD_MAX_LATENCY_MS } from './localLog';

// Parses a readings CSV exported by this web app (buildCsvContent) and shapes it
// for the "ข้อมูลทั้งวัน" page: one row per sample, one chart per sensor column.

export interface SensorDef {
  key: string;
  label: string;
  unit: string;
  group: SensorGroup;
  /** 0/1 signal, drawn as a step line. */
  binary?: boolean;
  /** Draw on a log axis (values must be > 0). */
  log?: boolean;
  /** Multiply the raw CSV value by this before showing it. */
  scale?: number;
  /** A fixed reference line, e.g. a firmware threshold. */
  reference?: { value: number; label: string };
}

export type SensorGroup = 'inside' | 'door' | 'compressor' | 'room' | 'link';

export const SENSOR_GROUPS: { id: SensorGroup; label: string }[] = [
  { id: 'inside', label: 'ภายในตู้' },
  { id: 'door', label: 'ประตูและการใช้งาน' },
  { id: 'compressor', label: 'คอมเพรสเซอร์' },
  { id: 'room', label: 'สภาพห้อง' },
  { id: 'link', label: 'การสื่อสารและระบบ' },
];

/** Same value as VIB_ON_THRESHOLD_G in firmware/node_b/config.h. */
export const VIB_ON_THRESHOLD_G = 0.015;

export const SENSORS: SensorDef[] = [
  { key: 't_air', label: 't_air · อุณหภูมิอากาศในตู้', unit: '°C', group: 'inside' },
  { key: 't_food', label: 't_food · อุณหภูมิอาหาร', unit: '°C', group: 'inside' },
  { key: 'pred_recovery_s', label: 'pred_recovery_s · เวลาคืนความเย็นที่ AI คาด', unit: 'วิ', group: 'inside' },
  { key: 'fan', label: 'fan · พัดลม (1 = เปิด)', unit: '', group: 'inside', binary: true },
  { key: 'door', label: 'door · ประตู (1 = เปิด)', unit: '', group: 'door', binary: true },
  { key: 'door_open_s', label: 'door_open_s · เวลาประตูเปิดค้าง', unit: 'วิ', group: 'door' },
  { key: 'light', label: 'light · แสงในตู้ (1 = สว่าง)', unit: '', group: 'door', binary: true },
  { key: 'pir', label: 'pir · ตรวจจับการเคลื่อนไหว (1 = เจอ)', unit: '', group: 'door', binary: true },
  {
    key: 'vib',
    label: 'vib · แรงสั่น RMS (สเกล log)',
    unit: 'g',
    group: 'compressor',
    log: true,
    reference: { value: VIB_ON_THRESHOLD_G, label: `เกณฑ์คอมทำงาน ${VIB_ON_THRESHOLD_G} g` },
  },
  { key: 'comp', label: 'comp · คอมเพรสเซอร์ที่ตรวจได้ (1 = ทำงาน)', unit: '', group: 'compressor', binary: true },
  { key: 'room_t', label: 'room_t · อุณหภูมิห้อง', unit: '°C', group: 'room' },
  { key: 'room_h', label: 'room_h · ความชื้นห้อง', unit: '%', group: 'room' },
  { key: 'rssi', label: 'rssi · ความแรงสัญญาณ', unit: 'dBm', group: 'link' },
  { key: 'latency_ms', label: 'latency · ความหน่วงที่เว็บวัดได้', unit: 'วิ', group: 'link', scale: 0.001 },
  { key: 'pdr_a', label: 'pdr_a · ส่งสำเร็จ Node A', unit: '%', group: 'link' },
  { key: 'pdr_b', label: 'pdr_b · ส่งสำเร็จ Node B', unit: '%', group: 'link' },
  { key: 'tx_fail_a', label: 'tx_fail_a · ส่งพลาด Node A', unit: 'ครั้ง', group: 'link' },
  { key: 'tx_fail_b', label: 'tx_fail_b · ส่งพลาด Node B', unit: 'ครั้ง', group: 'link' },
  { key: 'age_a_s', label: 'age_a_s · อายุข้อมูล Node A', unit: 'วิ', group: 'link' },
  { key: 'age_b_s', label: 'age_b_s · อายุข้อมูล Node B', unit: 'วิ', group: 'link' },
  { key: 'buf', label: 'buf · บัฟเฟอร์ค้างส่ง', unit: 'แถว', group: 'link' },
  { key: 'uptime_s', label: 'uptime · gateway เปิดต่อเนื่อง (ดิ่งลง = รีบูต)', unit: 'ชม.', group: 'link', scale: 1 / 3600 },
];

/** A row whose gateway timestamp lags the browser's receive time by this much is stale. */
export const STALE_LATENCY_MS = RECORD_MAX_LATENCY_MS;
/** Consecutive samples further apart than this are drawn as a gap. */
export const GAP_MS = 90_000;

export interface DayRow {
  /** Original CSV text, before numeric scaling, including unknown columns. */
  csvHeader?: string;
  csvLine?: string;
  /** Browser receive time (ms). */
  t: number;
  stale: boolean;
  /** Placeholder inserted to break lines across a data gap. */
  gap?: boolean;
  values: Record<string, number | null>;
}

export interface SensorStats {
  key: string;
  min: number | null;
  mean: number | null;
  max: number | null;
  /** Share of non-stale rows with no value, 0–100. */
  missingPct: number;
}

export interface DaySummary {
  rows: number;
  staleRows: number;
  gaps: number;
  startMs: number | null;
  endMs: number | null;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function toNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const s = raw.trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parses the readings CSV. Throws if it lacks the received_iso column, which
 * means the file is not a readings export (e.g. the events CSV).
 */
export function parseReadingsCsv(text: string): DayRow[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length === 0) return [];
  const header = splitCsvLine(lines[0]).map((h) => h.trim());
  const idx = (name: string) => header.indexOf(name);
  const iTime = idx('received_iso');
  if (iTime < 0) {
    throw new Error('ไฟล์นี้ไม่มีคอลัมน์ received_iso — ต้องเป็นไฟล์ค่าที่อ่านได้ (ไม่ใช่ไฟล์ events)');
  }
  const iLatency = idx('latency_ms');
  const cols = SENSORS.map((s) => ({ def: s, i: idx(s.key) }));

  const rows: DayRow[] = [];
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line);
    const t = Date.parse(cells[iTime] ?? '');
    if (!Number.isFinite(t)) continue;
    const latency = iLatency >= 0 ? toNumber(cells[iLatency]) : null;
    const values: Record<string, number | null> = {};
    for (const { def, i } of cols) {
      const n = i >= 0 ? toNumber(cells[i]) : null;
      values[def.key] = n === null ? null : n * (def.scale ?? 1);
    }
    rows.push({ t, stale: latency !== null && latency >= STALE_LATENCY_MS, values,
      csvHeader: lines[0], csvLine: line });
  }
  rows.sort((a, b) => a.t - b.t);
  return rows;
}

/** Export original cells and header, with a UTF-8 BOM for Excel. */
export function buildRangeCsv(rows: DayRow[]): string {
  const originals = rows.filter((r) => !r.gap && r.csvLine !== undefined);
  if (!originals.length) return '';
  return '\uFEFF' + [originals[0].csvHeader, ...originals.map((r) => r.csvLine)].join('\r\n') + '\r\n';
}

/** Stats per sensor over non-stale rows. */
export function computeSensorStats(rows: DayRow[]): SensorStats[] {
  const good = rows.filter((r) => !r.stale && !r.gap);
  return SENSORS.map((s) => {
    const vals = good.map((r) => r.values[s.key]).filter((v): v is number => v !== null);
    const round = (v: number) => Math.round(v * 1000) / 1000;
    return {
      key: s.key,
      min: vals.length ? round(Math.min(...vals)) : null,
      mean: vals.length ? round(vals.reduce((a, b) => a + b, 0) / vals.length) : null,
      max: vals.length ? round(Math.max(...vals)) : null,
      missingPct: good.length ? Math.round(((good.length - vals.length) / good.length) * 1000) / 10 : 0,
    };
  });
}

export function summarizeDay(rows: DayRow[]): DaySummary {
  let gaps = 0;
  for (let i = 1; i < rows.length; i++) if (rows[i].t - rows[i - 1].t > GAP_MS) gaps++;
  return {
    rows: rows.length,
    staleRows: rows.filter((r) => r.stale).length,
    gaps,
    startMs: rows.length ? rows[0].t : null,
    endMs: rows.length ? rows[rows.length - 1].t : null,
  };
}

/** Rows received within [from, to] (ms, inclusive). Rows are sorted by time. */
export function rowsInRange(rows: DayRow[], from: number, to: number): DayRow[] {
  return rows.filter((r) => r.t >= from && r.t <= to);
}

export interface SeriesPoint {
  t: number;
  v: number | null;
}

/**
 * One sensor's points for charting: stale values are blanked, and a null point is
 * inserted in each gap so the line breaks there instead of bridging it.
 */
export function sensorSeries(rows: DayRow[], def: SensorDef): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  rows.forEach((r, i) => {
    if (i > 0 && r.t - rows[i - 1].t > GAP_MS) out.push({ t: rows[i - 1].t + 1, v: null });
    const v = r.stale ? null : r.values[def.key];
    // A log axis cannot show 0 or negatives.
    out.push({ t: r.t, v: def.log && v !== null && v <= 0 ? null : v });
  });
  return out;
}

/**
 * Cuts a series down to about maxPoints for drawing. Each time bucket keeps its
 * first, lowest, highest and last point, so spikes and short 0/1 pulses (a door
 * opening) survive; null points (gaps) are kept so lines still break.
 */
export function downsampleSeries(series: SeriesPoint[], maxPoints: number): SeriesPoint[] {
  if (series.length <= maxPoints || series.length < 2) return series;
  const t0 = series[0].t;
  const span = series[series.length - 1].t - t0 || 1;
  const bucketMs = span / Math.max(1, Math.floor(maxPoints / 4));
  const out: SeriesPoint[] = [];
  let bucket: SeriesPoint[] = [];
  let bucketId = -1;

  const flush = () => {
    if (bucket.length === 0) return;
    let lo = bucket[0];
    let hi = bucket[0];
    for (const p of bucket) {
      if (p.v! < lo.v!) lo = p;
      if (p.v! > hi.v!) hi = p;
    }
    const keep = new Set([bucket[0], lo, hi, bucket[bucket.length - 1]]);
    for (const p of bucket) if (keep.has(p)) out.push(p);
    bucket = [];
  };

  for (const p of series) {
    if (p.v === null) {
      flush();
      if (out.length === 0 || out[out.length - 1].v !== null) out.push(p);
      bucketId = -1;
      continue;
    }
    const id = Math.floor((p.t - t0) / bucketMs);
    if (id !== bucketId) {
      flush();
      bucketId = id;
    }
    bucket.push(p);
  }
  flush();
  return out;
}
