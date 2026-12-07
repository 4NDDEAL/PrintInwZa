import type { FridgeEvent, FridgeShadow, HistoryPoint, RecordedSample } from '../types/fridge';

// Local backup of live (Blynk) telemetry in this browser's localStorage,
// so a refresh / closed tab during a demo does not lose the recorded data.
// Mock-mode data is never stored here.

const SAMPLES_KEY = 'sfg.localLog.samples.v1';
const EVENTS_KEY = 'sfg.localLog.events.v1';

export const MAX_LOCAL_SAMPLES = 4000;
export const MAX_LOCAL_EVENTS = 200;

/**
 * A snapshot whose gateway timestamp is older than this when it arrives is not
 * recorded: after a gateway reboot Blynk can hand back a packet from hours ago.
 */
export const RECORD_MAX_LATENCY_MS = 60_000;

/** Identity of an event: the same gateway event re-read after a reload has the same key. */
export function eventKey(e: FridgeEvent): string {
  return [e.ts, e.ev, e.code ?? '', e.node ?? '', e.seq ?? '', e.msg ?? '', e.fan ?? '', e.duration_s ?? ''].join('|');
}

/** Keeps the first copy of each event, in order. */
export function dedupeEvents(events: FridgeEvent[]): FridgeEvent[] {
  const seen = new Set<string>();
  return events.filter((e) => {
    const key = eventKey(e);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Whether a new snapshot should be appended to the recording. Skips a repeat of the
 * last recorded gateway timestamp (Blynk re-serving the same packet, e.g. right after
 * a page reload or while the gateway is stuck) and snapshots that arrive stale.
 */
export function shouldRecordSample(
  last: RecordedSample | undefined,
  shadow: FridgeShadow,
  latencyMs: number | null,
): boolean {
  if (latencyMs !== null && latencyMs > RECORD_MAX_LATENCY_MS) return false;
  if (last && shadow.ts > 0 && last.shadow.ts === shadow.ts) return false;
  return true;
}

function read<T>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function write<T>(key: string, items: T[], max: number): void {
  if (typeof window === 'undefined') return;
  let list = items.length > max ? items.slice(items.length - max) : items;
  // On quota errors drop the oldest half and retry, so the newest data is always kept.
  while (list.length > 0) {
    try {
      window.localStorage.setItem(key, JSON.stringify(list));
      return;
    } catch {
      list = list.slice(Math.ceil(list.length / 2));
    }
  }
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

export function loadLocalSamples(): RecordedSample[] {
  return read<RecordedSample>(SAMPLES_KEY).filter(
    (s) => s && typeof s.receivedAtMs === 'number' && s.shadow && typeof s.shadow === 'object',
  );
}

export function saveLocalSamples(samples: RecordedSample[]): void {
  write(SAMPLES_KEY, samples, MAX_LOCAL_SAMPLES);
}

/** Newest first, matching the timeline order. */
export function loadLocalEvents(): FridgeEvent[] {
  // Older logs can hold copies of one event (saved again on every reload): drop them.
  return dedupeEvents(read<FridgeEvent>(EVENTS_KEY).filter((e) => e && typeof e.ts === 'number'));
}

export function saveLocalEvents(events: FridgeEvent[]): void {
  write(EVENTS_KEY, dedupeEvents(events).slice(0, MAX_LOCAL_EVENTS), MAX_LOCAL_EVENTS);
}

export function clearLocalLog(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SAMPLES_KEY);
    window.localStorage.removeItem(EVENTS_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function localSamplesToHistory(samples: RecordedSample[]): HistoryPoint[] {
  return samples.map((s) => ({
    ts: s.shadow.ts || s.receivedAtMs,
    t_food: s.shadow.t_food,
    t_air: s.shadow.t_air,
    door: s.shadow.door,
    comp: s.shadow.comp,
  }));
}
