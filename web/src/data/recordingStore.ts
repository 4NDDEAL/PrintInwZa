import type { FridgeEvent, RecordedSample } from '../types/fridge';
import { dedupeEvents, eventKey, loadLocalEvents, loadLocalSamples, clearLocalLog } from './localLog';

// Durable recording of live (Blynk) data in this browser's IndexedDB.
//
// Nothing here ever deletes old data on its own: the recording keeps every
// sample until the user presses "ล้าง log ในเครื่อง". IndexedDB holds hundreds
// of MB, i.e. months of samples at one every ~3 s. Mock-mode data is never stored.

const DB_NAME = 'sfg-recording';
const DB_VERSION = 1;
const SAMPLES = 'samples';
const EVENTS = 'events';

export interface RecordingSummary {
  samples: number;
  firstMs: number | null;
  lastMs: number | null;
  events: number;
}

interface StoredEvent {
  key: string;
  event: FridgeEvent;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function isRecordingStoreAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  if (!isRecordingStoreAvailable()) return Promise.reject(new Error('เบราว์เซอร์นี้ไม่มี IndexedDB'));
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, DB_VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains(SAMPLES)) {
        const s = db.createObjectStore(SAMPLES, { autoIncrement: true });
        s.createIndex('receivedAtMs', 'receivedAtMs');
      }
      if (!db.objectStoreNames.contains(EVENTS)) {
        const e = db.createObjectStore(EVENTS, { keyPath: 'key' });
        e.createIndex('ts', 'event.ts');
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => {
      dbPromise = null;
      reject(open.error);
    };
  });
  return dbPromise;
}

/** For tests: forget the open connection so a fresh fake IndexedDB is used. */
export function resetRecordingStoreForTests(): void {
  dbPromise = null;
}

export async function appendSample(sample: RecordedSample): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(SAMPLES, 'readwrite');
  tx.objectStore(SAMPLES).add(sample);
  await done(tx);
}

/** Stores the event unless the same event is already stored. Returns true if it was new. */
export async function putEvent(event: FridgeEvent): Promise<boolean> {
  const db = await openDb();
  const tx = db.transaction(EVENTS, 'readwrite');
  const store = tx.objectStore(EVENTS);
  const key = eventKey(event);
  const existing = await req(store.getKey(key));
  if (existing === undefined) store.put({ key, event } satisfies StoredEvent);
  await done(tx);
  return existing === undefined;
}

/** Every stored sample, oldest first. */
export async function getAllSamples(): Promise<RecordedSample[]> {
  const db = await openDb();
  const tx = db.transaction(SAMPLES, 'readonly');
  const all = await req(tx.objectStore(SAMPLES).index('receivedAtMs').getAll());
  return all as RecordedSample[];
}

/** The newest `limit` samples, oldest first. */
export async function getRecentSamples(limit: number): Promise<RecordedSample[]> {
  const db = await openDb();
  const tx = db.transaction(SAMPLES, 'readonly');
  const index = tx.objectStore(SAMPLES).index('receivedAtMs');
  const out: RecordedSample[] = [];
  await new Promise<void>((resolve, reject) => {
    const cursorReq = index.openCursor(null, 'prev');
    cursorReq.onerror = () => reject(cursorReq.error);
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor || out.length >= limit) {
        resolve();
        return;
      }
      out.push(cursor.value as RecordedSample);
      cursor.continue();
    };
  });
  return out.reverse();
}

/** Every stored event, newest first. */
export async function getAllEvents(): Promise<FridgeEvent[]> {
  const db = await openDb();
  const tx = db.transaction(EVENTS, 'readonly');
  const all = (await req(tx.objectStore(EVENTS).getAll())) as StoredEvent[];
  return all.map((s) => s.event).sort((a, b) => b.ts - a.ts);
}

export async function getRecordingSummary(): Promise<RecordingSummary> {
  const db = await openDb();
  const tx = db.transaction([SAMPLES, EVENTS], 'readonly');
  const index = tx.objectStore(SAMPLES).index('receivedAtMs');
  const [samples, events, first, last] = await Promise.all([
    req(tx.objectStore(SAMPLES).count()),
    req(tx.objectStore(EVENTS).count()),
    req(index.openCursor(null, 'next')),
    req(index.openCursor(null, 'prev')),
  ]);
  return {
    samples,
    events,
    firstMs: first ? (first.value as RecordedSample).receivedAtMs : null,
    lastMs: last ? (last.value as RecordedSample).receivedAtMs : null,
  };
}

/** Deletes the whole recording. Only called when the user asks for it. */
export async function clearRecording(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([SAMPLES, EVENTS], 'readwrite');
  tx.objectStore(SAMPLES).clear();
  tx.objectStore(EVENTS).clear();
  await done(tx);
}

/**
 * Moves an old localStorage log (up to 4,000 samples / 200 events) into IndexedDB,
 * once. The localStorage copy is removed only after the IndexedDB write committed.
 */
let migrating: Promise<number> | null = null;

export async function migrateLocalStorageLog(): Promise<number> {
  // The app and the Blynk client both call this at startup: let one do the move.
  if (migrating) {
    await migrating.catch(() => 0);
    return 0;
  }
  migrating = moveLocalStorageLog();
  try {
    return await migrating;
  } finally {
    migrating = null;
  }
}

async function moveLocalStorageLog(): Promise<number> {
  const samples = loadLocalSamples();
  const events = dedupeEvents(loadLocalEvents());
  if (samples.length === 0 && events.length === 0) return 0;
  const db = await openDb();
  const tx = db.transaction([SAMPLES, EVENTS], 'readwrite');
  const sampleStore = tx.objectStore(SAMPLES);
  for (const s of samples) sampleStore.add(s);
  const eventStore = tx.objectStore(EVENTS);
  for (const e of events) eventStore.put({ key: eventKey(e), event: e } satisfies StoredEvent);
  await done(tx);
  clearLocalLog();
  return samples.length;
}

/**
 * Asks the browser not to evict this site's storage when the disk runs low.
 * Returns whether storage is persistent (false if the browser declined).
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
