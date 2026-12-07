import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFridgeClient, isValidBlynkServer } from './fridgeClient';

const config = { server: 'sgp1.blynk.cloud', token: 'test-token' };
const packet = JSON.stringify({ data: { t_air: 4, t_food: 5, door: 0, ts: 1700000000000 } });

describe('Blynk HTTPS client', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('accepts optional gateway diagnostics and clears them for older snapshots', async () => {
    const snapshots = [{ ntp_ok: 0, wifi_drops: 0 }, { ntp_ok: 1, ntp_age_s: 42, wifi_drops: 3 }, {}];
    const fetcher = vi.fn();
    snapshots.forEach((diagnostics, i) => fetcher.mockResolvedValueOnce({
      ok: true, json: async () => ({ v0: JSON.stringify({ data: { ts: Date.now() + i, ...diagnostics } }) }),
    }));
    vi.stubGlobal('fetch', fetcher);
    const onShadow = vi.fn();
    const stop = createFridgeClient('cloud', config).subscribe(onShadow, vi.fn());
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(onShadow.mock.calls.at(-1)?.[0]).toMatchObject({ ntp_ok: 0, wifi_drops: 0, ntp_age_s: undefined });
      await vi.advanceTimersByTimeAsync(3000);
      expect(onShadow.mock.calls.at(-1)?.[0]).toMatchObject(snapshots[1]);
      await vi.advanceTimersByTimeAsync(3000);
      expect(onShadow.mock.calls.at(-1)?.[0]).toMatchObject({ ntp_ok: undefined, ntp_age_s: undefined, wifi_drops: undefined });
    } finally { stop(); }
  });

  it('restricts token destinations to Blynk hosts', () => {
    expect(isValidBlynkServer('sgp1.blynk.cloud')).toBe(true);
    expect(isValidBlynkServer('blynk.cloud')).toBe(true);
    expect(isValidBlynkServer('blynk.cloud.attacker.example')).toBe(false);
    expect(isValidBlynkServer('https://attacker.example')).toBe(false);
  });

  it('does not refresh cached telemetry and stops polling after unsubscribe', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ v0: packet, v1: '' }) });
    vi.stubGlobal('fetch', fetcher);
    const client = createFridgeClient('cloud', config);
    const onShadow = vi.fn();
    const stop = client.subscribe(onShadow, vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    expect(onShadow).toHaveBeenCalledTimes(1);
    expect(onShadow.mock.calls[0][0].t_food).toBe(5);
    expect(onShadow.mock.calls[0][1]).toBe(Date.now());
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(onShadow).toHaveBeenCalledTimes(1);
    stop();
    await vi.advanceTimersByTimeAsync(10000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('encodes fan duration and state into the command datastream without claiming confirmation', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetcher);
    const client = createFridgeClient('cloud', config);
    await client.sendCommand({ fan: 1, duration_s: 30 });
    const url = fetcher.mock.calls[0][0] as URL;
    expect(url.hostname).toBe('sgp1.blynk.cloud');
    expect(url.pathname).toBe('/external/api/update');
    expect(JSON.parse(url.searchParams.get('v2')!)).toEqual({ fan: 1, duration_s: 30 });
    fetcher.mockResolvedValueOnce({ ok: false, status: 400 });
    await expect(client.sendCommand({ fan: 0, duration_s: 30 })).rejects.toThrow('HTTP 400');
  });

  it('preserves a missing vibration reading and recovers when readings resume', async () => {
    const snapshots = [0.002, null, 0.017].map(vib => JSON.stringify({ data: { vib, ts: Date.now() } }));
    const fetcher = vi.fn();
    for (const v0 of snapshots) fetcher.mockResolvedValueOnce({ ok: true, json: async () => ({ v0 }) });
    vi.stubGlobal('fetch', fetcher);
    const client = createFridgeClient('cloud', config);
    const onShadow = vi.fn();
    const stop = client.subscribe(onShadow, vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    expect(onShadow.mock.calls.at(-1)?.[0].vib).toBe(0.002);
    await vi.advanceTimersByTimeAsync(3000);
    expect(onShadow.mock.calls.at(-1)?.[0].vib).toBeNull();
    await vi.advanceTimersByTimeAsync(3000);
    expect(onShadow.mock.calls.at(-1)?.[0].vib).toBe(0.017);
    stop();
  });

  it('reports HTTP errors without exposing the token', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 400 }));
    const client = createFridgeClient('cloud', config);
    const state = vi.fn();
    client.onConnectionState(state);
    const stop = client.subscribe(vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    expect(state.mock.calls.at(-1)?.[0]).toBe('error');
    expect(state.mock.calls.at(-1)?.[1]).not.toContain(config.token);
    stop();
  });

  it('marks cached telemetry stale and returns to live when the gateway publishes again', async () => {
    let v0 = JSON.stringify({ data: { vib: 0.004, ts: Date.now() } });
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => ({ ok: true, json: async () => ({ v0 }) })));
    const client = createFridgeClient('cloud', config);
    const state = vi.fn();
    const onShadow = vi.fn();
    client.onConnectionState(state);
    const stop = client.subscribe(onShadow, vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    expect(state.mock.calls.at(-1)?.[0]).toBe('live');
    await vi.advanceTimersByTimeAsync(18000);
    expect(state.mock.calls.at(-1)?.[0]).toBe('stale');
    expect(onShadow).toHaveBeenCalledTimes(1);
    v0 = JSON.stringify({ data: { vib: 0.007, ts: Date.now() } });
    await vi.advanceTimersByTimeAsync(3000);
    expect(state.mock.calls.at(-1)?.[0]).toBe('live');
    expect(onShadow).toHaveBeenCalledTimes(2);
    stop();
  });

  it('does not claim live telemetry when Blynk returns no snapshot or no timestamp', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ v0: JSON.stringify({ data: { vib: 0.004 } }) }) });
    vi.stubGlobal('fetch', fetcher);
    const client = createFridgeClient('cloud', config);
    const state = vi.fn();
    client.onConnectionState(state);
    const stop = client.subscribe(vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    expect(state.mock.calls.at(-1)?.[0]).toBe('connecting');
    await vi.advanceTimersByTimeAsync(3000);
    expect(state.mock.calls.at(-1)?.[0]).toBe('stale');
    stop();
  });
});
