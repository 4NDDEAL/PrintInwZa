import { describe, expect, it } from 'vitest';
import {
  GAP_MS,
  computeSensorStats,
  parseReadingsCsv,
  summarizeDay,
  toChartPoints,
} from './sensorDay';

const HEADER =
  '﻿received_iso,ts,latency_ms,t_air,t_food,light,door,door_open_s,vib,comp,fan,room_t,room_h,pir,pred_recovery_s,anomaly,alert,seq_a,seq_b,age_a_s,age_b_s,tx_fail_a,tx_fail_b,pdr_a,pdr_b,buf,rssi,uptime_s,fw';

const row = (iso: string, latency: number, tAir: string, roomT = '29.1', uptime = '3600') =>
  `${iso},0,${latency},${tAir},1.5,0,0,0,0.001,0,0,${roomT},66,0,0.5,0,COMPRESSOR_STOPPED,1,1,0,0,0,0,100,100,0,-45,${uptime},gw-0.1.0`;

describe('parseReadingsCsv', () => {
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

  it('ignores stale rows in stats', () => {
    const tAir = computeSensorStats(rows).find((s) => s.key === 't_air')!;
    expect(tAir.max).toBe(1);
    expect(tAir.min).toBe(0.5);
    const roomT = computeSensorStats(rows).find((s) => s.key === 'room_t')!;
    expect(roomT.missingPct).toBe(33.3);
  });

  it('breaks lines across gaps and blanks stale values', () => {
    const pts = toChartPoints(rows);
    expect(pts).toHaveLength(5);
    expect(pts[2].t_air).toBeNull(); // stale
    expect(pts[3].t_air).toBeNull(); // gap marker
    expect(pts[4].t! - pts[3].t!).toBeGreaterThan(GAP_MS);
    expect(summarizeDay(rows)).toMatchObject({ rows: 4, staleRows: 1, gaps: 1 });
  });
});
