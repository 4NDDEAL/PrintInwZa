import { describe, expect, it } from 'vitest';
import {
  GAP_MS,
  SENSORS,
  buildRangeCsv,
  computeSensorStats,
  downsampleSeries,
  parseReadingsCsv,
  rowsInRange,
  sensorSeries,
  summarizeDay,
  type SeriesPoint,
} from './sensorDay';

const HEADER =
  '﻿received_iso,ts,latency_ms,t_air,t_food,light,door,door_open_s,vib,comp,fan,room_t,room_h,pir,pred_recovery_s,anomaly,alert,seq_a,seq_b,age_a_s,age_b_s,tx_fail_a,tx_fail_b,pdr_a,pdr_b,buf,rssi,uptime_s,fw';

const row = (iso: string, latency: number, tAir: string, roomT = '29.1', uptime = '3600') =>
  `${iso},0,${latency},${tAir},1.5,0,0,0,0.001,0,0,${roomT},66,0,0.5,0,COMPRESSOR_STOPPED,1,1,0,0,0,0,100,100,0,-45,${uptime},gw-0.1.0`;

describe('parseReadingsCsv', () => {
  it('exports the applied rows with original header, raw units and quoted Thai cells', () => {
    const header = 'received_iso,latency_ms,uptime_s,extra';
    const first = '2026-12-07T04:00:00Z,2000,3600,"ตู้, เย็น"';
    const second = '2026-12-07T05:00:00Z,90000,7200,"มี ""คำพูด"""';
    const rows = parseReadingsCsv('\uFEFF' + [header, second, first].join('\r\n'));
    const selected = rowsInRange(rows, rows[0].t, rows[0].t);
    expect(buildRangeCsv(selected)).toBe(`\uFEFF${header}\r\n${first}\r\n`);
    expect(buildRangeCsv(rows)).toContain(second);
    expect(buildRangeCsv([])).toBe('');
    expect(parseReadingsCsv(buildRangeCsv(rows))).toEqual(rows);
  });

  it('reads values, strips the BOM, scales and flags stale rows', () => {
    const csv = [
      HEADER,
      row('2026-12-07T04:00:04.000Z', 3000, '0.75'),
      row('2026-12-07T04:00:00.000Z', 2000, '0.56', ''),
      row('2026-12-07T04:00:08.000Z', 90_000, '2.38'),
    ].join('\r\n');
    const rows = parseReadingsCsv(csv);
    expect(rows).toHaveLength(3);
    expect(rows[0].values.t_air).toBe(0.56); // sorted by time
    expect(rows[0].values.room_t).toBeNull();
    expect(rows[1].values.latency_ms).toBe(3); // ms -> s
    expect(rows[1].values.uptime_s).toBe(1); // s -> h
    expect(rows[2].stale).toBe(true);
  });

  it('rejects the events CSV', () => {
    expect(() => parseReadingsCsv('time_iso,ts,ev\n2026-12-07T00:00:00Z,1,door_open')).toThrow();
  });
});

describe('stats and chart points', () => {
  const csv = [
    HEADER,
    row('2026-12-07T04:00:00.000Z', 2000, '0.5', ''),
    row('2026-12-07T04:00:04.000Z', 2000, '1.0'),
    row('2026-12-07T04:00:08.000Z', 90_000, '9.0'),
    row('2026-12-07T04:10:00.000Z', 2000, '0.6'),
  ].join('\n');
  const rows = parseReadingsCsv(csv);

  it('picks the rows inside a time window', () => {
    const from = Date.parse('2026-12-07T04:00:04.000Z');
    const to = Date.parse('2026-12-07T04:00:08.000Z');
    expect(rowsInRange(rows, from, to).map((r) => r.values.t_air)).toEqual([1, 9]);
  });

  it('ignores stale rows in stats', () => {
    const tAir = computeSensorStats(rows).find((s) => s.key === 't_air')!;
    expect(tAir.max).toBe(1);
    expect(tAir.min).toBe(0.5);
    const roomT = computeSensorStats(rows).find((s) => s.key === 'room_t')!;
    expect(roomT.missingPct).toBe(33.3);
  });

  it('breaks lines across gaps and blanks stale values', () => {
    const tAir = SENSORS.find((s) => s.key === 't_air')!;
    const pts = sensorSeries(rows, tAir);
    expect(pts).toHaveLength(5);
    expect(pts[2].v).toBeNull(); // stale
    expect(pts[3].v).toBeNull(); // gap marker
    expect(pts[4].t - pts[3].t).toBeGreaterThan(GAP_MS);
    expect(summarizeDay(rows)).toMatchObject({ rows: 4, staleRows: 1, gaps: 1 });
  });
});

describe('downsampleSeries', () => {
  // 4,000 samples, 3 s apart: flat 0 with one 2-sample pulse to 1 and a gap.
  const series: SeriesPoint[] = Array.from({ length: 4000 }, (_, i) => ({
    t: i * 3000,
    v: i === 1234 || i === 1235 ? 1 : 0,
  }));
  series.splice(3000, 0, { t: 2999 * 3000 + 1, v: null });

  it('cuts the point count but keeps short pulses and gaps', () => {
    const out = downsampleSeries(series, 600);
    expect(out.length).toBeLessThanOrEqual(700);
    expect(out.some((p) => p.v === 1)).toBe(true);
    expect(out.filter((p) => p.v === null)).toHaveLength(1);
    // Still in time order.
    expect(out.every((p, i) => i === 0 || p.t >= out[i - 1].t)).toBe(true);
  });

  it('leaves short series alone', () => {
    expect(downsampleSeries(series.slice(0, 10), 600)).toHaveLength(10);
  });
});
