import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: { data: number }) => void) | null = null;
  private timers = new Map<number, ReturnType<typeof setTimeout>>();

  constructor() { FakeWorker.instances.push(this); }
  postMessage({ id, ms, cancel }: { id: number; ms?: number; cancel?: boolean }) {
    if (cancel) {
      clearTimeout(this.timers.get(id));
      this.timers.delete(id);
    } else {
      this.timers.set(id, setTimeout(() => {
        this.timers.delete(id);
        this.onmessage?.({ data: id });
      }, ms));
    }
  }
}

describe.each(['fallback', 'worker'] as const)('backgroundTimeout (%s)', (mode) => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    FakeWorker.instances = [];
    vi.stubGlobal('Worker', mode === 'worker' ? FakeWorker : undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('calls back exactly once at the deadline, never before', async () => {
    const { backgroundTimeout } = await import('./ticker');
    const cb = vi.fn();
    backgroundTimeout(cb, 1000);
    vi.advanceTimersByTime(999);
    expect(cb).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(cb).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(FakeWorker.instances).toHaveLength(mode === 'worker' ? 1 : 0);
  });

  it('cancels before the deadline, including a late worker message', async () => {
    const { backgroundTimeout } = await import('./ticker');
    const cb = vi.fn();
    const cancel = backgroundTimeout(cb, 1000);
    vi.advanceTimersByTime(500);
    cancel();
    cancel();
    FakeWorker.instances[0]?.onmessage?.({ data: 1 });
    vi.advanceTimersByTime(1000);
    expect(cb).not.toHaveBeenCalled();
  });

  it('keeps simultaneous timers and their cancellations independent', async () => {
    const { backgroundTimeout } = await import('./ticker');
    const first = vi.fn(), second = vi.fn(), cancelled = vi.fn();
    backgroundTimeout(first, 100);
    backgroundTimeout(second, 200);
    const cancel = backgroundTimeout(cancelled, 150);
    cancel();
    vi.advanceTimersByTime(100);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(second).toHaveBeenCalledTimes(1);
    expect(cancelled).not.toHaveBeenCalled();
    expect(FakeWorker.instances).toHaveLength(mode === 'worker' ? 1 : 0);
  });
});
