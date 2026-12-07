import { describe, expect, it } from 'vitest';
import type { FridgeShadow, RecordedSample } from '../types/fridge';
import {
  buildCsvContent,
  buildEventsCsvContent,
  computeLatencyStats,
  computeSampleLatencyMs,
  deriveStatus,
} from './deriveStatus';

function makeShadow(overrides: Partial<FridgeShadow> = {}): FridgeShadow {
  return {
    t_air: 4.5,
    t_food: 4.8,
    light: 0,
    door: 0,
    door_open_s: 0,
    vib: 0.012,
    comp: 1,
    fan: 0,
    room_t: 29.5,
    room_h: 61.0,
    pir: 0,
    pred_recovery_s: -1,
    anomaly: 0,
    alert: '',
    seq_a: 120,
    seq_b: 450,
    age_a_s: 1,
    age_b_s: 1,
    tx_fail_a: 0,
    tx_fail_b: 0,
    pdr_a: 99.6,
    pdr_b: 100.0,
    buf: 0,
    rssi: -55,
    uptime_s: 3600,
    fw: 'gw-0.1.0',
    ts: 1_763_280_000_000,
    ...overrides,
  };
}

describe('deriveStatus', () => {
  const baseNow = 1_763_280_002_000;

  it('returns NO DATA when shadow is null', () => {
    const res = deriveStatus(null, baseNow, null);
    expect(res.state).toBe('NO DATA');
  });

  it('returns NO DATA when last shadow was received more than 15 seconds ago', () => {
    const shadow = makeShadow();
    const res = deriveStatus(shadow, baseNow, baseNow - 15_001);
    expect(res.state).toBe('NO DATA');
  });

  it('does not treat exactly 15 seconds as NO DATA', () => {
    const shadow = makeShadow();
    const res = deriveStatus(shadow, baseNow, baseNow - 15_000);
    expect(res.state).toBe('OK');
  });

  it('returns OK when temperatures, door, nodes, and alert are normal', () => {
    const shadow = makeShadow({ t_food: 5.9, door: 0, age_a_s: 2, age_b_s: 1 });
    const res = deriveStatus(shadow, baseNow, baseNow - 1000);
    expect(res.state).toBe('OK');
  });

  it('returns WARNING when door is open', () => {
    const shadow = makeShadow({ door: 1, door_open_s: 12, t_food: 4.9 });
    const res = deriveStatus(shadow, baseNow, baseNow - 1000);
    expect(res.state).toBe('WARNING');
    expect(res.headlineTh).toContain('ประตูเปิด');
  });

  it('returns WARNING when t_food is between 6 and 8 inclusive', () => {
    const atSix = deriveStatus(makeShadow({ t_food: 6.0 }), baseNow, baseNow - 500);
    const atEight = deriveStatus(makeShadow({ t_food: 8.0 }), baseNow, baseNow - 500);
    expect(atSix.state).toBe('WARNING');
    expect(atEight.state).toBe('WARNING');
  });

  it('returns ALERT when t_food exceeds 13 C', () => {
    const shadow = makeShadow({ t_food: 13.1 });
    const res = deriveStatus(shadow, baseNow, baseNow - 500);
    expect(res.state).toBe('ALERT');
  });

  it('returns ALERT when alert field is non-empty', () => {
    const shadow = makeShadow({ alert: 'DOOR_LEFT_OPEN', door: 1, door_open_s: 65 });
    const res = deriveStatus(shadow, baseNow, baseNow - 500);
    expect(res.state).toBe('ALERT');
    expect(res.reasonTh).toContain('DOOR_LEFT_OPEN');
  });

  it('returns ALERT when Node A or Node B age exceeds 30 s', () => {
    const offlineA = deriveStatus(makeShadow({ age_a_s: 31 }), baseNow, baseNow - 500);
    const offlineB = deriveStatus(makeShadow({ age_b_s: 35 }), baseNow, baseNow - 500);
    expect(offlineA.state).toBe('ALERT');
    expect(offlineB.state).toBe('ALERT');
  });

  it('gives ALERT priority over WARNING when both conditions occur', () => {
    const shadow = makeShadow({ door: 1, t_food: 13.5 });
    const res = deriveStatus(shadow, baseNow, baseNow - 500);
    expect(res.state).toBe('ALERT');
  });

  it('handles null t_food gracefully without false ALERT', () => {
    const shadow = makeShadow({ t_food: null });
    const res = deriveStatus(shadow, baseNow, baseNow - 500);
    expect(res.state).toBe('OK');
  });
});

describe('latency and CSV helpers', () => {
  it('computes sample latency and summary stats', () => {
    const s1: RecordedSample = {
      receivedAtMs: 1_763_280_000_120,
      latencyMs: computeSampleLatencyMs(1_763_280_000_000, 1_763_280_000_120),
      shadow: makeShadow(),
    };
    const s2: RecordedSample = {
      receivedAtMs: 1_763_280_002_300,
      latencyMs: computeSampleLatencyMs(1_763_280_002_000, 1_763_280_002_300),
      shadow: makeShadow({ ts: 1_763_280_002_000 }),
    };

    const stats = computeLatencyStats([s1, s2]);
    expect(stats).toEqual({
      lastMs: 300,
      meanMs: 210,
      minMs: 120,
      maxMs: 300,
      samples: 2,
    });
  });

  it('builds RFC-compatible CSV with all contract columns', () => {
    const csv = buildCsvContent([
      {
        receivedAtMs: 1_763_280_000_150,
        latencyMs: 150,
        shadow: makeShadow({ alert: 'TEMP_HIGH, check' }),
      },
    ]);
    const lines = csv.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('seq_a,seq_b,age_a_s,age_b_s');
    expect(lines[1]).toContain('"TEMP_HIGH, check"');
  });
});

describe('gateway diagnostics CSV', () => {
  it('exports diagnostics and leaves absent fields blank for old recordings', () => {
    const sample = { receivedAtMs: 1763280000150, latencyMs: 150, shadow: makeShadow() };
    const csv = buildCsvContent([sample, { ...sample, shadow: makeShadow({ ntp_ok: 0, ntp_age_s: 42, wifi_drops: 3 }) }]);
    const lines = csv.split('\n');
    expect(lines[0]).toMatch(/,ntp_ok,ntp_age_s,wifi_drops$/);
    expect(lines[1]).toMatch(/,,,$/);
    expect(lines[2]).toMatch(/,0,42,3$/);
  });
});

describe('buildEventsCsvContent', () => {
  it('writes events oldest-first and escapes messages', () => {
    const csv = buildEventsCsvContent([
      { id: 'b', ev: 'alert', code: 'DOOR_LEFT_OPEN', msg: 'open, "long"', ts: 2000 },
      { id: 'a', ev: 'fan_cmd', fan: 1, duration_s: 30, ts: 1000 },
    ]);
    const lines = csv.split('\n');
    expect(lines[0]).toBe('time_iso,ts,ev,code,node,seq,fan,duration_s,msg');
    expect(lines[1]).toContain(',1000,fan_cmd,,,,1,30,');
    expect(lines[2]).toContain(',2000,alert,DOOR_LEFT_OPEN,,,,,"open, ""long"""');
  });
});
