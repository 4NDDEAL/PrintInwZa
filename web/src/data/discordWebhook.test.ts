import { describe, expect, it, vi } from 'vitest';
import type { FridgeShadow } from '../types/fridge';
import {
  formatCustomDiscordMessage,
  formatDiscordAlertMessage,
  isValidDiscordWebhookUrl,
  sendDiscordWebhook,
} from './discordWebhook';
import { createFridgeClient } from './fridgeClient';

function sampleShadow(overrides: Partial<FridgeShadow> = {}): FridgeShadow {
  return {
    t_air: 5.1,
    t_food: 4.8,
    light: 0,
    door: 0,
    door_open_s: 0,
    vib: 0.013,
    comp: 1,
    fan: 0,
    room_t: 29.4,
    room_h: 61.0,
    pir: 0,
    pred_recovery_s: -1,
    anomaly: 0,
    alert: '',
    seq_a: 100,
    seq_b: 200,
    age_a_s: 1,
    age_b_s: 0,
    tx_fail_a: 0,
    tx_fail_b: 0,
    pdr_a: 99.6,
    pdr_b: 100.0,
    buf: 0,
    rssi: -55,
    uptime_s: 3600,
    fw: 'gw-0.1.0-sim',
    ts: 1_763_280_000_000,
    ...overrides,
  };
}

describe('discordWebhook helpers', () => {
  it('validates Discord webhook URLs and rejects placeholders', () => {
    expect(
      isValidDiscordWebhookUrl(
        'https://discord.com/api/webhooks/123456789012345678/AbCdEf_123-xyz',
      ),
    ).toBe(true);
    expect(
      isValidDiscordWebhookUrl(
        'https://discord.com/api/webhooks/your-webhook-id/your-webhook-token',
      ),
    ).toBe(false);
    expect(
      isValidDiscordWebhookUrl('https://discord.com/api/webhooks/REPLACE_ME'),
    ).toBe(false);
    expect(isValidDiscordWebhookUrl('https://example.com/hook')).toBe(false);
  });

  it('formats alert messages for all simulated codes', () => {
    const doorMsg = formatDiscordAlertMessage(
      'DOOR_LEFT_OPEN',
      sampleShadow({ door: 1, door_open_s: 62, t_food: 7.9 }),
    );
    expect(doorMsg).toContain('[DOOR_LEFT_OPEN]');
    expect(doorMsg).toContain('62 s');

    const tempMsg = formatDiscordAlertMessage(
      'TEMP_HIGH',
      sampleShadow({ t_food: 8.6, t_air: 10.2 }),
    );
    expect(tempMsg).toContain('[TEMP_HIGH]');
    expect(tempMsg).toContain('8.60 C');

    const compMsg = formatDiscordAlertMessage(
      'COMPRESSOR_STOPPED',
      sampleShadow({ comp: 0 }),
    );
    expect(compMsg).toContain('[COMPRESSOR_STOPPED]');

    const offlineMsg = formatDiscordAlertMessage(
      'NODE_OFFLINE',
      sampleShadow({ age_b_s: 35 }),
    );
    expect(offlineMsg).toContain('[NODE_OFFLINE]');
    expect(offlineMsg).toContain('35 s');

    const testMsg = formatDiscordAlertMessage('TEST_ALERT', sampleShadow());
    expect(testMsg).toContain('[TEST_ALERT]');
  });

  it('formats custom Discord notifications with optional telemetry suffix', () => {
    const plain = formatCustomDiscordMessage('  รีบปิดประตูตู้เย็นด้วย!  ', sampleShadow(), false);
    expect(plain).toBe('รีบปิดประตูตู้เย็นด้วย!');

    const withTelemetry = formatCustomDiscordMessage(
      'ทดสอบแจ้งเตือน',
      sampleShadow({ t_food: 7.4, t_air: 9.1, door: 1, door_open_s: 24 }),
      true,
    );
    expect(withTelemetry).toContain('ทดสอบแจ้งเตือน');
    expect(withTelemetry).toContain('t_food: 7.4°C');
    expect(withTelemetry).toContain('เปิด (24s)');

    expect(formatCustomDiscordMessage('   ', sampleShadow(), true)).toBe('');
  });

  it('returns an error for invalid webhook URL without calling fetch', async () => {
    const res = await sendDiscordWebhook('hello', 'invalid-url');
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
  });

  it('POSTs JSON content when given a valid webhook URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 204,
      text: async () => '',
    });
    vi.stubGlobal('fetch', fetchMock);

    const url = 'https://discord.com/api/webhooks/1234567890/AbCdEfGhIjK';
    const res = await sendDiscordWebhook('test message', url);

    expect(res.ok).toBe(true);
    expect(res.status).toBe(204);
    expect(fetchMock).toHaveBeenCalledWith(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'test message' }),
    });

    vi.unstubAllGlobals();
  });
});

describe('MockFridgeClient manual signal controls', () => {
  it('supports manual scenarios, telemetry updates, and reset', () => {
    const client = createFridgeClient('mock');
    let latestShadow: FridgeShadow | null = null;
    const unsub = client.subscribe(
      (s) => {
        latestShadow = s;
      },
      () => {},
    );

    expect(client.getMockAutoCycle?.()).toBe(false);

    const tempShadow = client.triggerMockScenario?.('TEMP_HIGH');
    expect(tempShadow?.alert).toBe('TEMP_HIGH');
    expect(tempShadow?.t_food).toBe(13.6);

    client.setMockTelemetry?.({ t_food: 6.8, door: 1 });
    expect(latestShadow).not.toBeNull();
    expect(latestShadow!.t_food).toBe(6.8);
    expect(latestShadow!.door).toBe(1);

    const resetShadow = client.triggerMockScenario?.('RESET');
    expect(resetShadow?.alert).toBe('');
    expect(resetShadow?.door).toBe(0);
    expect(resetShadow?.t_food).toBe(4.6);

    unsub();
  });
});
