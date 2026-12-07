import type { FridgeShadow } from '../types/fridge';

const DISCORD_URL_STORAGE_KEY = 'sfg-discord-webhook-url';
const DISCORD_ENABLED_STORAGE_KEY = 'sfg-discord-webhook-enabled';

export type MockAlertCode =
  | 'DOOR_LEFT_OPEN'
  | 'TEMP_HIGH'
  | 'COMPRESSOR_STOPPED'
  | 'NODE_OFFLINE'
  | 'TEST_ALERT';

export interface DiscordSendResult {
  ok: boolean;
  status?: number;
  error?: string;
  sentAtMs: number;
  message: string;
}

export function isValidDiscordWebhookUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.includes('your-webhook-') || trimmed.includes('REPLACE_ME')) {
    return false;
  }
  return /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/.test(
    trimmed,
  );
}

export function readEnvDiscordWebhookUrl(): string {
  const raw = (import.meta.env.VITE_DISCORD_WEBHOOK_URL ?? '').trim();
  return isValidDiscordWebhookUrl(raw) ? raw : '';
}

export function readSavedDiscordWebhookUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = (window.localStorage.getItem(DISCORD_URL_STORAGE_KEY) ?? '').trim();
    return isValidDiscordWebhookUrl(raw) ? raw : '';
  } catch {
    return '';
  }
}

export function readDiscordWebhookUrl(): string {
  return readSavedDiscordWebhookUrl() || readEnvDiscordWebhookUrl();
}

export function saveDiscordWebhookUrl(url: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = url.trim();
    if (!trimmed) {
      window.localStorage.removeItem(DISCORD_URL_STORAGE_KEY);
    } else {
      window.localStorage.setItem(DISCORD_URL_STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignore storage errors
  }
}

export function readDiscordEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const saved = window.localStorage.getItem(DISCORD_ENABLED_STORAGE_KEY);
    if (saved === '0' || saved === 'false') return false;
    if (saved === '1' || saved === 'true') return true;
  } catch {
    // Ignore storage errors
  }
  return Boolean(readDiscordWebhookUrl());
}

export function saveDiscordEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DISCORD_ENABLED_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function formatDiscordAlertMessage(
  code: MockAlertCode,
  shadow: FridgeShadow,
): string {
  const foodStr =
    shadow.t_food !== null && Number.isFinite(shadow.t_food)
      ? shadow.t_food.toFixed(2)
      : 'N/A';
  const airStr =
    shadow.t_air !== null && Number.isFinite(shadow.t_air)
      ? shadow.t_air.toFixed(2)
      : 'N/A';

  switch (code) {
    case 'DOOR_LEFT_OPEN':
      return `🚨 [DOOR_LEFT_OPEN] Fridge door left open for ${shadow.door_open_s} s (t_food=${foodStr} C, t_air=${airStr} C) [Web Simulator]`;
    case 'TEMP_HIGH':
      return `🔥 [TEMP_HIGH] t_food=${foodStr} C (> 13.0 C) · t_air=${airStr} C [Web Simulator]`;
    case 'COMPRESSOR_STOPPED':
      return `⚠️ [COMPRESSOR_STOPPED] Compressor off > 45 min while door closed (t_food=${foodStr} C) [Web Simulator]`;
    case 'NODE_OFFLINE':
      return `📵 [NODE_OFFLINE] Node B offline (${Math.max(shadow.age_b_s, 35)} s without packets) [Web Simulator]`;
    case 'TEST_ALERT':
      return `✅ [TEST_ALERT] Smart Fridge Guard webhook OK (triggered manually from Web Dashboard · t_food=${foodStr} C)`;
  }
}

export function formatCustomDiscordMessage(
  customText: string,
  shadow: FridgeShadow | null,
  includeTelemetry: boolean,
): string {
  const base = customText.trim();
  if (!base) return '';
  if (!includeTelemetry || !shadow) return base.slice(0, 2000);

  const foodStr =
    shadow.t_food !== null && Number.isFinite(shadow.t_food)
      ? `${shadow.t_food.toFixed(1)}°C`
      : 'N/A';
  const airStr =
    shadow.t_air !== null && Number.isFinite(shadow.t_air)
      ? `${shadow.t_air.toFixed(1)}°C`
      : 'N/A';
  const doorStr = shadow.door === 1 ? `เปิด (${shadow.door_open_s}s)` : 'ปิด';
  return `${base}\n(t_food: ${foodStr} | t_air: ${airStr} | ประตู: ${doorStr})`.slice(
    0,
    2000,
  );
}

export async function sendDiscordWebhook(
  message: string,
  webhookUrl: string = readDiscordWebhookUrl(),
): Promise<DiscordSendResult> {
  const sentAtMs = Date.now();
  const target = webhookUrl.trim();
  if (!isValidDiscordWebhookUrl(target)) {
    return {
      ok: false,
      error: 'ยังไม่ได้ตั้งค่า Discord Webhook URL ที่ถูกต้อง',
      sentAtMs,
      message,
    };
  }

  try {
    const res = await fetch(target, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        content: message,
      }),
    });

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const text = await res.text();
        if (text) detail = `${detail}: ${text.slice(0, 120)}`;
      } catch {
        // Ignore body read error
      }
      return {
        ok: false,
        status: res.status,
        error: detail,
        sentAtMs,
        message,
      };
    }

    return {
      ok: true,
      status: res.status,
      sentAtMs,
      message,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'ส่งคำขอไปยัง Discord Webhook ไม่สำเร็จ',
      sentAtMs,
      message,
    };
  }
}
