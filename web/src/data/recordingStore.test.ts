import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import type { FridgeEvent, FridgeShadow, RecordedSample } from '../types/fridge';
import {
  appendSample,
  clearRecording,
  getAllEvents,
  getAllSamples,
  getRecentSamples,
  getRecordingSummary,
  migrateLocalStorageLog,
  putEvent,
  resetRecordingStoreForTests,
} from './recordingStore';

const sample = (receivedAtMs: number): RecordedSample => ({
  receivedAtMs,
  latencyMs: 2000,
  shadow: { ts: receivedAtMs - 2000 } as FridgeShadow,
});

const event = (over: Partial<FridgeEvent> = {}): FridgeEvent => ({
  id: 'x',
  ev: 'door_open',
  node: 'B',
  seq: 1,
  ts: 1000,
  ...over,
});

// Minimal localStorage for the migration test (node has none).
class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  resetRecordingStoreForTests();
});

describe('recordingStore', () => {
  it('keeps every sample, far past the old 4,000 cap', async () => {
    for (let i = 0; i < 5000; i++) await appendSample(sample(1_000_000 + i * 3000));
    const summary = await getRecordingSummary();
    expect(summary.samples).toBe(5000);
    expect(summary.firstMs).toBe(1_000_000);
    expect(summary.lastMs).toBe(1_000_000 + 4999 * 3000);
    expect(await getAllSamples()).toHaveLength(5000);
    const recent = await getRecentSamples(3);
    expect(recent.map((s) => s.receivedAtMs)).toEqual([
      1_000_000 + 4997 * 3000,
      1_000_000 + 4998 * 3000,
      1_000_000 + 4999 * 3000,
    ]);
  });

  it('stores each event once and returns them newest first', async () => {
    expect(await putEvent(event())).toBe(true);
    expect(await putEvent(event({ id: 'reloaded-copy' }))).toBe(false);
    await putEvent(event({ seq: 2, ts: 2000 }));
    const events = await getAllEvents();
    expect(events.map((e) => e.ts)).toEqual([2000, 1000]);
  });

  it('clears only when asked', async () => {
    await appendSample(sample(1));
    await putEvent(event());
    await clearRecording();
    expect(await getRecordingSummary()).toMatchObject({ samples: 0, events: 0, firstMs: null });
  });

  it('moves the old localStorage log over once, without duplicates', async () => {
    const storage = new MemoryStorage();
    const g = globalThis as unknown as { window?: { localStorage: MemoryStorage } };
    g.window = { localStorage: storage };
    try {
      storage.setItem('sfg.localLog.samples.v1', JSON.stringify([sample(10), sample(20)]));
      storage.setItem('sfg.localLog.events.v1', JSON.stringify([event(), event({ id: 'dup' })]));
      expect(await migrateLocalStorageLog()).toBe(2);
      expect(storage.getItem('sfg.localLog.samples.v1')).toBeNull();
      expect(await migrateLocalStorageLog()).toBe(0);
      expect(await getRecordingSummary()).toMatchObject({ samples: 2, events: 1 });

      // Two callers at startup (app + Blynk client) must not copy the log twice.
      storage.setItem('sfg.localLog.samples.v1', JSON.stringify([sample(30)]));
      const counts = await Promise.all([migrateLocalStorageLog(), migrateLocalStorageLog()]);
      expect(counts.sort()).toEqual([0, 1]);
      expect(await getRecordingSummary()).toMatchObject({ samples: 3 });
    } finally {
      delete g.window;
    }
  });
});
