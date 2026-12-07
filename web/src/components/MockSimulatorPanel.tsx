import {
  BellRing,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  DoorClosed,
  DoorOpen,
  Flame,
  Loader2,
  MessageSquarePlus,
  Radio,
  RotateCcw,
  Send,
  Settings2,
  SlidersHorizontal,
  WifiOff,
} from 'lucide-react';
import { useState } from 'react';
import {
  isValidDiscordWebhookUrl,
  type DiscordSendResult,
  type MockAlertCode,
} from '../data/discordWebhook';
import type { MockTelemetryPatch } from '../data/fridgeClient';
import { formatClockTime } from '../domain/deriveStatus';
import type { FridgeShadow } from '../types/fridge';

interface MockSimulatorPanelProps {
  shadow: FridgeShadow | null;
  autoCycle: boolean;
  onToggleAutoCycle: (next: boolean) => void;
  onTriggerScenario: (scenario: MockAlertCode | 'RESET') => void;
  onUpdateTelemetry: (patch: MockTelemetryPatch) => void;
  onPushPacket: () => void;
  discordUrl: string;
  discordEnabled: boolean;
  onToggleDiscordEnabled: (next: boolean) => void;
  onSaveDiscordUrl: (url: string) => void;
  discordSending: boolean;
  lastDiscordResult: DiscordSendResult | null;
  onSendCustomDiscord: (message: string, includeTelemetry: boolean) => void;
}

export function MockSimulatorPanel({
  shadow,
  autoCycle,
  onToggleAutoCycle,
  onTriggerScenario,
  onUpdateTelemetry,
  onPushPacket,
  discordUrl,
  discordEnabled,
  onToggleDiscordEnabled,
  onSaveDiscordUrl,
  discordSending,
  lastDiscordResult,
  onSendCustomDiscord,
}: MockSimulatorPanelProps) {
  const [showFineTuning, setShowFineTuning] = useState(false);
  const [showWebhookEdit, setShowWebhookEdit] = useState(false);
  const [draftUrl, setDraftUrl] = useState(discordUrl);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [customMessage, setCustomMessage] = useState('');
  const [includeTelemetry, setIncludeTelemetry] = useState(false);

  const hasValidWebhook = isValidDiscordWebhookUrl(discordUrl);
  const isDoorOpen = shadow?.door === 1;
  const isCompOn = shadow?.comp === 1;
  const isNodeBOffline = (shadow?.age_b_s ?? 0) > 30;
  const currentFood = shadow?.t_food ?? 4.6;
  const currentAir = shadow?.t_air ?? 4.9;

  const handleSaveWebhook = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftUrl.trim();
    if (trimmed && !isValidDiscordWebhookUrl(trimmed)) {
      setUrlError('รูปแบบ URL ไม่ถูกต้อง ต้องขึ้นต้นด้วย https://discord.com/api/webhooks/...');
      return;
    }
    setUrlError(null);
    onSaveDiscordUrl(trimmed);
    setShowWebhookEdit(false);
  };

  return (
    <section
      aria-label="แผงควบคุมจำลองสัญญาณและทดสอบ Discord"
      className="border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
    >
      <div className="mx-auto max-w-[1360px] px-4 py-3 text-xs sm:px-6">
        {/* Top Row: Mode & Discord Status */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
              <Radio className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
              แผงยิงสัญญาณจำลอง (Manual Simulator)
            </span>

            <button
              type="button"
              onClick={() => onToggleAutoCycle(!autoCycle)}
              aria-pressed={autoCycle}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                autoCycle
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              title="เปิดหรือปิดการจำลองเปิดประตูอัตโนมัติทุก 20 วินาที"
            >
              <span>{autoCycle ? 'Auto Loop: เปิดอยู่' : 'โหมดกดเอง: Manual'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!hasValidWebhook}
              onClick={() => onToggleDiscordEnabled(!discordEnabled)}
              aria-pressed={hasValidWebhook && discordEnabled}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                hasValidWebhook && discordEnabled
                  ? 'border-[var(--ok-border)] bg-[var(--ok-soft)] text-[var(--ok)]'
                  : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
              }`}
            >
              <BellRing className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {!hasValidWebhook
                  ? 'Discord: ยังไม่ตั้งค่า'
                  : discordEnabled
                    ? 'ยิงเข้า Discord จริง: เปิด'
                    : 'ยิงเข้า Discord จริง: ปิด'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setDraftUrl(discordUrl);
                setUrlError(null);
                setShowWebhookEdit((v) => !v);
              }}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              <Settings2 className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>Webhook</span>
            </button>

            <button
              type="button"
              onClick={() => setShowFineTuning((v) => !v)}
              aria-expanded={showFineTuning}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>ปรับค่าละเอียด</span>
              {showFineTuning ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Manual Trigger Buttons */}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onUpdateTelemetry({ door: isDoorOpen ? 0 : 1 })}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
              isDoorOpen
                ? 'border-[var(--warn-border)] bg-[var(--warn-soft)] text-[var(--warn)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            {isDoorOpen ? (
              <DoorClosed className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <DoorOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{isDoorOpen ? 'ปิดประตู' : 'เปิดประตู (WARNING)'}</span>
          </button>

          <button
            type="button"
            onClick={() => onTriggerScenario('DOOR_LEFT_OPEN')}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--alert-border)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--alert)] transition-colors hover:bg-[var(--alert-soft)]"
          >
            <DoorOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>ยิง DOOR_LEFT_OPEN</span>
          </button>

          <button
            type="button"
            onClick={() => onTriggerScenario('TEMP_HIGH')}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--alert-border)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--alert)] transition-colors hover:bg-[var(--alert-soft)]"
          >
            <Flame className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>ยิง TEMP_HIGH (13.6°C)</span>
          </button>

          <button
            type="button"
            onClick={() => onTriggerScenario('COMPRESSOR_STOPPED')}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--warn-border)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--warn)] transition-colors hover:bg-[var(--warn-soft)]"
          >
            <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>ยิง COMPRESSOR_STOPPED</span>
          </button>

          <button
            type="button"
            onClick={() => onTriggerScenario('NODE_OFFLINE')}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--alert-border)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--alert)] transition-colors hover:bg-[var(--alert-soft)]"
          >
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>ยิง NODE_OFFLINE</span>
          </button>

          <button
            type="button"
            onClick={() => onTriggerScenario('TEST_ALERT')}
            disabled={discordSending}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
          >
            {discordSending ? (
              <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>ยิงทดสอบ Discord</span>
          </button>

          <button
            type="button"
            onClick={() => onTriggerScenario('RESET')}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>รีเซ็ตปกติ (OK)</span>
          </button>
        </div>

        {/* Custom Discord Notification Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!customMessage.trim() || discordSending) return;
            onSendCustomDiscord(customMessage, includeTelemetry);
          }}
          className="mt-2.5 flex flex-col gap-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 sm:flex-row sm:items-center"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <MessageSquarePlus
              className="h-4 w-4 shrink-0 text-[var(--accent)]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={customMessage}
              onChange={(e) => setCustomMessage(e.target.value)}
              maxLength={1800}
              aria-label="ข้อความแจ้งเตือน Discord แบบกำหนดเอง"
              placeholder="พิมพ์ข้อความแจ้งเตือน Discord เอง... เช่น 🚨 ตู้เย็นเปิดค้าง รีบมาปิดด้วย!"
              className="min-h-[44px] w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs text-[var(--text-secondary)] select-none hover:text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={includeTelemetry}
                onChange={(e) => setIncludeTelemetry(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>แนบค่าอุณหภูมิ/ประตู</span>
            </label>

            <button
              type="submit"
              disabled={!customMessage.trim() || discordSending}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {discordSending ? (
                <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>ส่งข้อความเข้า Discord</span>
            </button>
          </div>
        </form>

        {/* Discord Delivery Feedback */}
        {(discordSending || lastDiscordResult) && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs" role="status">
            {discordSending ? (
              <span className="inline-flex items-center gap-1.5 text-[var(--accent)] font-medium">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                กำลังส่งแจ้งเตือนไปยัง Discord Webhook…
              </span>
            ) : lastDiscordResult ? (
              lastDiscordResult.ok ? (
                <span className="inline-flex items-center gap-1.5 text-[var(--ok)] font-medium">
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ส่งเข้า Discord สำเร็จ ({formatClockTime(lastDiscordResult.sentAtMs)}) ·{' '}
                  <code className="font-mono-data text-[11px] text-[var(--text-secondary)]">
                    {lastDiscordResult.message}
                  </code>
                </span>
              ) : (
                <span className="text-[var(--alert)] font-medium">
                  ส่งเข้า Discord ไม่สำเร็จ: {lastDiscordResult.error}
                </span>
              )
            ) : null}
          </div>
        )}

        {/* Optional Webhook URL Editor */}
        {showWebhookEdit && (
          <form
            onSubmit={handleSaveWebhook}
            className="mt-3 flex flex-col gap-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 sm:flex-row sm:items-end"
          >
            <label className="block flex-1">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                Discord Webhook URL (เก็บในเบราว์เซอร์เครื่องนี้เท่านั้น)
              </span>
              <input
                type="url"
                value={draftUrl}
                onChange={(e) => setDraftUrl(e.target.value)}
                placeholder="https://discord.com/api/webhooks/..."
                className="font-mono-data mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 text-xs text-[var(--text-primary)]"
              />
            </label>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="inline-flex min-h-[44px] items-center rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
              >
                บันทึก URL
              </button>
              <button
                type="button"
                onClick={() => setShowWebhookEdit(false)}
                className="inline-flex min-h-[44px] items-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-primary)]"
              >
                ปิด
              </button>
            </div>
            {urlError && (
              <p className="text-xs font-medium text-[var(--alert)] sm:basis-full">
                {urlError}
              </p>
            )}
          </form>
        )}

        {/* Collapsible Fine-Tuning Telemetry Controls */}
        {showFineTuning && (
          <div className="mt-3 grid grid-cols-1 gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {/* t_food control */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[var(--text-secondary)]">
                  อุณหภูมิอาหาร (t_food)
                </span>
                <span className="font-mono-data tabular-nums font-bold text-[var(--text-primary)]">
                  {currentFood.toFixed(1)} °C
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTelemetry({ t_food: Number((currentFood - 0.5).toFixed(2)) })
                  }
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 font-mono-data font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                >
                  -0.5°C
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTelemetry({ t_food: Number((currentFood + 0.5).toFixed(2)) })
                  }
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 font-mono-data font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                >
                  +0.5°C
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => onUpdateTelemetry({ t_food: 4.5, t_air: 4.8 })}
                  className="min-h-[36px] rounded-md border border-[var(--ok-border)] bg-[var(--ok-soft)] px-1.5 font-medium text-[var(--ok)]"
                >
                  4.5° OK
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateTelemetry({ t_food: 6.8, t_air: 7.4 })}
                  className="min-h-[36px] rounded-md border border-[var(--warn-border)] bg-[var(--warn-soft)] px-1.5 font-medium text-[var(--warn)]"
                >
                  6.8° WARN
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateTelemetry({ t_food: 13.8, t_air: 15.1 })}
                  className="min-h-[36px] rounded-md border border-[var(--alert-border)] bg-[var(--alert-soft)] px-1.5 font-medium text-[var(--alert)]"
                >
                  8.8° ALERT
                </button>
              </div>
            </div>

            {/* t_air control */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[var(--text-secondary)]">
                  อุณหภูมิอากาศ (t_air)
                </span>
                <span className="font-mono-data tabular-nums font-bold text-[var(--text-primary)]">
                  {currentAir.toFixed(1)} °C
                </span>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTelemetry({ t_air: Number((currentAir - 0.5).toFixed(2)) })
                  }
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 font-mono-data font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                >
                  -0.5°C
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTelemetry({ t_air: Number((currentAir + 0.5).toFixed(2)) })
                  }
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 font-mono-data font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                >
                  +0.5°C
                </button>
              </div>
            </div>

            {/* Hardware state toggles */}
            <div className="flex flex-col gap-2">
              <span className="font-medium text-[var(--text-secondary)]">
                สถานะฮาร์ดแวร์จำลอง
              </span>
              <button
                type="button"
                onClick={() => onUpdateTelemetry({ comp: isCompOn ? 0 : 1 })}
                className={`inline-flex min-h-[44px] items-center justify-between rounded-lg border px-3 font-semibold ${
                  isCompOn
                    ? 'border-[var(--ok-border)] bg-[var(--ok-soft)] text-[var(--ok)]'
                    : 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                <span>คอมเพรสเซอร์</span>
                <span>{isCompOn ? 'ON' : 'OFF'}</span>
              </button>
              <button
                type="button"
                onClick={() => onUpdateTelemetry({ nodeOffline: !isNodeBOffline })}
                className={`inline-flex min-h-[44px] items-center justify-between rounded-lg border px-3 font-semibold ${
                  isNodeBOffline
                    ? 'border-[var(--alert-border)] bg-[var(--alert-soft)] text-[var(--alert)]'
                    : 'border-[var(--ok-border)] bg-[var(--ok-soft)] text-[var(--ok)]'
                }`}
              >
                <span>Node B</span>
                <span>{isNodeBOffline ? 'OFFLINE' : 'ONLINE'}</span>
              </button>
            </div>

            {/* Manual Packet Push */}
            <div className="flex flex-col justify-between gap-2">
              <div>
                <span className="font-medium text-[var(--text-secondary)]">
                  ยิงแพ็กเก็ตเข้ากราฟทันที
                </span>
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                  ส่ง Shadow + อัปเดตเลข seq ทันทีโดยไม่ต้องรอรอบ 2 วินาที
                </p>
              </div>
              <button
                type="button"
                onClick={onPushPacket}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>ยิงแพ็กเก็ตทันที (Push)</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
