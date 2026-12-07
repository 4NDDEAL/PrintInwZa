import { describe, expect, it } from 'vitest';
import type { FridgeEvent, FridgeShadow, RecordedSample } from '../types/fridge';
import { RECORD_MAX_LATENCY_MS, dedupeEvents, eventKey, shouldRecordSample } from './localLog';

const ev = (over: Partial<FridgeEvent> = {}): FridgeEvent => ({
  id: 'x',
  ev: 'door_open',
  node: 'B',
  seq: 115,
  ts: 1_796_530_232_113,
  ...over,
});

describe('event de-duplication', () => {
  it('treats a re-read of the same gateway event as one event, whatever its id', () => {
    expect(eventKey(ev({ id: 'a' }))).toBe(eventKey(ev({ id: 'b' })));
    const list = [ev(), ev({ id: 'again' }), ev({ seq: 116 }), ev()];
    expect(dedupeEvents(list)).toHaveLength(2);
  });

  it('keeps distinct events at the same time', () => {
    const list = [ev(), ev({ ev: 'alert', code: 'DOOR_LEFT_OPEN', node: undefined, seq: undefined })];
    expect(dedupeEvents(list)).toHaveLength(2);
  });
});

describe('shouldRecordSample', () => {
  const shadow = (ts: number) => ({ ts }) as FridgeShadow;
  const sample = (ts: number): RecordedSample => ({ receivedAtMs: ts + 2000, latencyMs: 2000, shadow: shadow(ts) });

  it('records a new packet', () => {
    expect(shouldRecordSample(sample(1000), shadow(4000), 2500)).toBe(true);
    expect(shouldRecordSample(undefined, shadow(4000), 2500)).toBe(true);
  });

  it('skips a repeat of the last gateway timestamp', () => {
    expect(shouldRecordSample(sample(4000), shadow(4000), 9000)).toBe(false);
  });

  it('skips a packet that arrives stale', () => {
    expect(shouldRecordSample(sample(1000), shadow(4000), RECORD_MAX_LATENCY_MS + 1)).toBe(false);
  });
});
