// Timers that keep running while the tab is in the background.
//
// Chrome throttles chained setTimeout calls in a hidden tab to about once a
// minute after 5 minutes ("intensive throttling"), which would turn a 3 s poll
// into a 60 s poll during a long recording. Timers inside a dedicated Web Worker
// are not throttled that way, so the delay runs there and the callback runs here.
// Falls back to a plain setTimeout where workers are unavailable (tests, old browsers).

const WORKER_SOURCE = `
const timers = new Map();
onmessage = (e) => {
  const { id, ms, cancel } = e.data;
  if (cancel) { clearTimeout(timers.get(id)); timers.delete(id); return; }
  timers.set(id, setTimeout(() => { timers.delete(id); postMessage(id); }, ms));
};
`;

let worker: Worker | null | undefined;
let nextId = 0;
const pending = new Map<number, () => void>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined') {
      worker = null;
      return worker;
    }
    const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
    const w = new Worker(url);
    w.onmessage = (e: MessageEvent<number>) => {
      const cb = pending.get(e.data);
      pending.delete(e.data);
      cb?.();
    };
    w.onerror = () => {
      // e.g. a Content-Security-Policy that blocks blob: workers: hand waiting callbacks to setTimeout.
      worker = null;
      w.terminate();
      const waiting = [...pending.values()];
      pending.clear();
      for (const cb of waiting) setTimeout(cb, 0);
    };
    worker = w;
  } catch {
    worker = null;
  }
  return worker;
}

/** Runs `cb` once after `ms`, even in a background tab. Returns a cancel function. */
export function backgroundTimeout(cb: () => void, ms: number): () => void {
  const w = getWorker();
  if (!w) {
    const handle = setTimeout(cb, ms);
    return () => clearTimeout(handle);
  }
  const id = ++nextId;
  pending.set(id, cb);
  w.postMessage({ id, ms });
  return () => {
    if (pending.delete(id)) worker?.postMessage({ id, cancel: true });
  };
}
