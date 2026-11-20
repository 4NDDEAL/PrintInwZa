import {
  Activity,
  Cloud,
  FlaskConical,
  KeyRound,
  Moon,
  RefreshCw,
  Snowflake,
  Sun,
  WifiOff,
} from 'lucide-react';
import { useState } from 'react';
import { isValidBlynkServer, type DataSourceMode, type BlynkConfig } from '../data/fridgeClient';
import { formatClockTime } from '../domain/deriveStatus';
import type { ConnectionState } from '../types/fridge';

export type ThemePreference = 'system' | 'light' | 'dark';

interface TopHeaderProps {
  dataMode: DataSourceMode;
  onDataModeChange: (mode: DataSourceMode) => void;
  hasCloudCredentials: boolean;
  savedCloudConfig: BlynkConfig | null;
  onSaveCloudConfig: (cfg: BlynkConfig) => void;
  onClearCloudConfig: () => void;
  connectionState: ConnectionState;
  connectionDetail?: string;
  lastReceivedMs: number | null;
  resolvedTheme: 'light' | 'dark';
  onThemeChange: (next: ThemePreference) => void;
}

export function TopHeader({
  dataMode,
  onDataModeChange,
  hasCloudCredentials,
  savedCloudConfig,
  onSaveCloudConfig,
  onClearCloudConfig,
  connectionState,
  connectionDetail,
  lastReceivedMs,
  resolvedTheme,
  onThemeChange,
}: TopHeaderProps) {
  const [showCloudSetup, setShowCloudSetup] = useState(false);
  const [server, setServer] = useState(savedCloudConfig?.server ?? 'blynk.cloud');
  const [token, setToken] = useState(savedCloudConfig?.token ?? '');
  const [formError, setFormError] = useState<string | null>(null);

  const isMock = dataMode === 'mock';

  const connBadge = (() => {
    switch (connectionState) {
      case 'live':
        return {
          label: 'Live Cloud',
          dotClass: 'bg-[var(--ok)]',
          textClass: 'text-[var(--ok)]',
          icon: Activity,
        };
      case 'mock':
        return {
          label: 'จำลองสด',
          dotClass: 'bg-[var(--accent)]',
          textClass: 'text-[var(--accent)]',
          icon: FlaskConical,
        };
      case 'stale':
        return {
          label: 'ข้อมูลไม่อัปเดต',
          dotClass: 'bg-[var(--warn)]',
          textClass: 'text-[var(--warn)]',
          icon: WifiOff,
        };
      case 'connecting':
      case 'reconnecting':
        return {
          label: connectionState === 'connecting' ? 'กำลังเชื่อมต่อ' : 'กำลังต่อใหม่',
          dotClass: 'bg-[var(--warn)]',
          textClass: 'text-[var(--warn)]',
          icon: RefreshCw,
        };
      default:
        return {
          label: 'ยังไม่เชื่อมต่อ',
          dotClass: 'bg-[var(--alert)]',
          textClass: 'text-[var(--alert)]',
          icon: WifiOff,
        };
    }
  })();

  const ConnIcon = connBadge.icon;

  const dataModeSwitcher = (
    <div
      className="inline-flex shrink-0 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5"
      role="group"
      aria-label="เลือกแหล่งข้อมูล"
    >
      <button
        type="button"
        onClick={() => onDataModeChange('mock')}
        aria-pressed={isMock}
        aria-label="ใช้ข้อมูลจำลอง (Mock Data)"
        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] px-2.5 text-xs font-semibold transition-colors ${
          isMock
            ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <FlaskConical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Mock</span>
      </button>
      <button
        type="button"
        onClick={() => onDataModeChange('cloud')}
        aria-pressed={!isMock}
        aria-label="ใช้ข้อมูลจริงจาก Cloud (Blynk)"
        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] px-2.5 text-xs font-semibold transition-colors ${
          !isMock
            ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Cloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Cloud</span>
      </button>
    </div>
  );

  const themeSwitcher = (
    <div
      className="inline-flex shrink-0 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5"
      role="group"
      aria-label="เลือกธีมสีหน้าจอ"
    >
      <button
        type="button"
        onClick={() => onThemeChange('light')}
        aria-pressed={resolvedTheme === 'light'}
        aria-label="โหมดสว่าง (Light)"
        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] px-2.5 text-xs font-semibold transition-colors ${
          resolvedTheme === 'light'
            ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Sun className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>สว่าง</span>
      </button>
      <button
        type="button"
        onClick={() => onThemeChange('dark')}
        aria-pressed={resolvedTheme === 'dark'}
        aria-label="โหมดมืด (Dark)"
        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] px-2.5 text-xs font-semibold transition-colors ${
          resolvedTheme === 'dark'
            ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Moon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>มืด</span>
      </button>
    </div>
  );

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidBlynkServer(server.trim()) || !token.trim()) {
      setFormError('กรอก Server (เช่น sgp1.blynk.cloud) และ Auth Token ของ Gateway');
      return;
    }
    setFormError(null);
    onSaveCloudConfig({ server: server.trim(), token: token.trim() });
    setShowCloudSetup(false);
  };

  return (
    <header
      className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]"
      role="banner"
    >
      <div className="mx-auto flex max-w-[1360px] flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[var(--border-hairline)] bg-[var(--accent-soft)] text-[var(--accent)]"
              aria-hidden="true"
            >
              <Snowflake className="h-5 w-5" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight text-[var(--text-primary)] sm:text-lg">
                Smart Fridge Guard
              </h1>
              <p className="truncate text-xs text-[var(--text-secondary)]">
                ระบบเฝ้าระวังตู้เย็นอัจฉริยะ · Blynk
              </p>
            </div>
          </div>

          <div className="sm:hidden">{themeSwitcher}</div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
          {isMock && (
            <span
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[var(--warn-border)] bg-[var(--warn-soft)] px-2.5 py-1 text-xs font-semibold tracking-wide text-[var(--warn)]"
              title="กำลังแสดงข้อมูลจำลองสำหรับทดสอบ UI ก่อนต่อฮาร์ดแวร์"
            >
              <FlaskConical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              MOCK DATA
            </span>
          )}

          <div
            className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs"
            title={connectionDetail}
            aria-live="polite"
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${connBadge.dotClass}`}
              aria-hidden="true"
            />
            <ConnIcon
              className={`h-3.5 w-3.5 shrink-0 ${connBadge.textClass} ${
                connectionState === 'reconnecting' ? 'animate-spin' : ''
              }`}
              aria-hidden="true"
            />
            <span className={`font-semibold ${connBadge.textClass}`}>
              {connBadge.label}
            </span>
            <span className="text-[var(--border-strong)]" aria-hidden="true">
              |
            </span>
            <span className="font-mono-data tabular-nums text-[var(--text-secondary)]">
              {lastReceivedMs ? formatClockTime(lastReceivedMs) : '--:--:--'}
            </span>
          </div>

          {dataModeSwitcher}
          <div className="hidden sm:block">{themeSwitcher}</div>
        </div>
      </div>

      {/* Cloud Mode Bar: Status & Optional Inline Blynk Credentials Setup */}
      {!isMock && (
        <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
          <div className="mx-auto max-w-[1360px] px-4 py-2.5 text-xs sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[var(--text-secondary)]">
                <Cloud className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <span>
                  {hasCloudCredentials
                    ? `โหมดข้อมูลจริง Blynk (${connectionDetail ?? 'กำลังเชื่อมต่อ HTTPS'})`
                    : 'ยังไม่ได้ตั้งค่า Credential ของ Blynk (ใส่ใน .env.local หรือกรอกเพื่อทดลองเชื่อมจากเบราว์เซอร์)'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowCloudSetup((v) => !v)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
                >
                  <KeyRound className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                  <span>
                    {showCloudSetup
                      ? 'ปิดฟอร์มตั้งค่า'
                      : hasCloudCredentials
                        ? 'แก้ค่า Blynk'
                        : 'ตั้งค่า Blynk'}
                  </span>
                </button>
                {!hasCloudCredentials && (
                  <button
                    type="button"
                    onClick={() => onDataModeChange('mock')}
                    className="inline-flex min-h-[44px] items-center rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                  >
                    สลับกลับ Mock
                  </button>
                )}
              </div>
            </div>

            {showCloudSetup && (
              <form
                onSubmit={handleSaveForm}
                className="mt-3 grid grid-cols-1 gap-2.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 sm:grid-cols-2 lg:grid-cols-3"
              >
                <label className="block">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    Blynk Server
                  </span>
                  <input
                    type="text"
                    value={server}
                    onChange={(e) => setServer(e.target.value)}
                    placeholder="sgp1.blynk.cloud"
                    className="font-mono-data mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 text-xs text-[var(--text-primary)]"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    Device Auth Token
                  </span>
                  <input
                    type="password"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="token"
                    className="font-mono-data mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-page)] px-3 text-xs text-[var(--text-primary)]"
                  />
                </label>



                <div className="flex items-end gap-2">
                  <button
                    type="submit"
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                  >
                    เชื่อมต่อ Cloud
                  </button>
                  {savedCloudConfig && (
                    <button
                      type="button"
                      onClick={() => {
                        onClearCloudConfig();
                        setServer('blynk.cloud');
                        setToken('');
                      }}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                    >
                      ล้างค่า
                    </button>
                  )}
                </div>

                {formError && (
                  <p className="text-xs font-medium text-[var(--alert)] sm:col-span-2 lg:col-span-3">
                    {formError}
                  </p>
                )}
                <p className="text-xs text-[var(--text-muted)] sm:col-span-2 lg:col-span-3">
                  ใช้ Auth Token ของ Gateway ผ่าน HTTPS เก็บไว้เฉพาะเซสชันเบราว์เซอร์นี้ ห้ามเผยแพร่ Token หรือใส่ในเว็บสาธารณะ
                </p>
              </form>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
