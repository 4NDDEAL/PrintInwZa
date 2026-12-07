import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Download,
  ListChecks,
  Radio,
  Router,
  Server,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  NODE_OFFLINE_AGE_S,
  formatUptime,
} from '../domain/deriveStatus';
import type { FridgeShadow, LatencyStats } from '../types/fridge';

interface SystemHealthProps {
  shadow: FridgeShadow | null;
  latencyStats: LatencyStats;
  recordedCount: number;
  onExportCsv: () => void;
  eventCount?: number;
  onExportEventsCsv?: () => void;
  /** True when live samples are being backed up to this browser's localStorage. */
  localLogEnabled?: boolean;
  onClearLocalLog?: () => void;
}

function getNodeStatusMeta(ageSeconds: number | undefined) {
  if (ageSeconds === undefined) {
    return {
      label: 'รอข้อมูล',
      dot: 'bg-[var(--nodata)]',
      text: 'text-[var(--nodata)]',
      badge: 'border-[var(--nodata-border)] bg-[var(--nodata-soft)]',
    };
  }
  if (ageSeconds > NODE_OFFLINE_AGE_S) {
    return {
      label: 'ออฟไลน์',
      dot: 'bg-[var(--alert)]',
      text: 'text-[var(--alert)]',
      badge: 'border-[var(--alert-border)] bg-[var(--alert-soft)]',
    };
  }
  if (ageSeconds > 10) {
    return {
      label: 'ล่าช้า',
      dot: 'bg-[var(--warn)]',
      text: 'text-[var(--warn)]',
      badge: 'border-[var(--warn-border)] bg-[var(--warn-soft)]',
    };
  }
  return {
    label: 'ออนไลน์',
    dot: 'bg-[var(--ok)]',
    text: 'text-[var(--ok)]',
    badge: 'border-[var(--ok-border)] bg-[var(--ok-soft)]',
  };
}

export function SystemHealth({
  shadow,
  latencyStats,
  recordedCount,
  onExportCsv,
  eventCount = 0,
  onExportEventsCsv,
  localLogEnabled = false,
  onClearLocalLog,
}: SystemHealthProps) {
  // Open by default on laptop/desktop (>= 1024 px) for demo visibility; collapsible on phone
  const [isOpen, setIsOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.innerWidth >= 1024;
  });

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setIsOpen(true);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const nodeAStatus = getNodeStatusMeta(shadow?.age_a_s);
  const nodeBStatus = getNodeStatusMeta(shadow?.age_b_s);

  return (
    <section
      aria-labelledby="system-health-heading"
      className="surface-panel flex h-full flex-col overflow-hidden"
    >
      <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <button
          type="button"
          onClick={() => setIsOpen((v) => !v)}
          aria-expanded={isOpen}
          aria-controls="system-health-body"
          className="flex min-h-[44px] flex-1 items-center justify-between gap-3 text-left"
        >
          <div className="min-w-0">
            <h2
              id="system-health-heading"
              className="text-base font-semibold text-[var(--text-primary)] sm:text-lg"
            >
              สุขภาพระบบ (System Health)
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Node A / Node B · Gateway · Latency &amp; PDR
            </p>
          </div>
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
            {isOpen ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
          </span>
        </button>

        <button
          type="button"
          onClick={onExportCsv}
          disabled={recordedCount === 0}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Download className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
          <span>Export CSV ({recordedCount})</span>
        </button>
        {onExportEventsCsv && (
          <button
            type="button"
            onClick={onExportEventsCsv}
            disabled={eventCount === 0}
            title="Export เหตุการณ์ (แจ้งเตือน, ประตู, พัดลม) เป็นไฟล์ CSV"
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ListChecks className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
            <span>Export เหตุการณ์ ({eventCount})</span>
          </button>
        )}
        {localLogEnabled && onClearLocalLog && (
          <button
            type="button"
            onClick={onClearLocalLog}
            disabled={recordedCount === 0}
            title="ข้อมูลจริงถูกบันทึกไว้ในเครื่องนี้ (localStorage) และกลับมาหลังรีเฟรช"
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>ล้าง log ในเครื่อง</span>
          </button>
        )}
      </div>

      {isOpen && (
        <div
          id="system-health-body"
          className="space-y-4 border-t border-[var(--border-hairline)] p-4 sm:p-5"
        >
          {/* Signature Move: 3-Hop Cold-Chain Signal Strip (Node A/B -> Gateway -> Blynk) */}
          <div
            className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_1fr_auto_1fr] sm:items-center"
            aria-label="เส้นทางข้อมูล Node ไปยัง Cloud"
          >
            <div className="surface-inset flex items-center gap-2.5 px-3 py-2.5">
              <Radio className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  ESP-NOW Nodes
                </p>
                <p className="font-mono-data tabular-nums text-xs text-[var(--text-secondary)]">
                  A#{shadow?.seq_a ?? '—'} · B#{shadow?.seq_b ?? '—'}
                </p>
              </div>
            </div>

            <div className="hidden justify-center sm:flex" aria-hidden="true">
              <ArrowRight className="h-4 w-4 text-[var(--text-muted)]" />
            </div>

            <div className="surface-inset flex items-center gap-2.5 px-3 py-2.5">
              <Router className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  Gateway ESP32
                </p>
                <p className="font-mono-data tabular-nums text-xs text-[var(--text-secondary)]">
                  {shadow ? `${shadow.rssi} dBm · buf ${shadow.buf}` : '—'}
                </p>
              </div>
            </div>

            <div className="hidden justify-center sm:flex" aria-hidden="true">
              <ArrowRight className="h-4 w-4 text-[var(--text-muted)]" />
            </div>

            <div className="surface-inset flex items-center gap-2.5 px-3 py-2.5">
              <Server className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  End-to-End Latency
                </p>
                <p className="font-mono-data tabular-nums text-xs text-[var(--text-secondary)]">
                  {latencyStats.lastMs !== null
                    ? `${latencyStats.lastMs} ms (เฉลี่ย ${latencyStats.meanMs} ms)`
                    : 'รอ NTP sync'}
                </p>
              </div>
            </div>
          </div>

          {/* Separate Node A & Node B Liveness Cards (Scalability evidence) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* Node A */}
            <div className="surface-inset p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Node A · ในตู้เย็น
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    DS18B20 ×2, LDR, พัดลม 5V
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-semibold ${nodeAStatus.badge} ${nodeAStatus.text}`}
                >
                  <span className={`h-2 w-2 rounded-full ${nodeAStatus.dot}`} />
                  {nodeAStatus.label}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div>
                  <dt className="text-[var(--text-muted)]">ล่าสุด (age_a_s)</dt>
                  <dd className="font-mono-data tabular-nums font-semibold text-[var(--text-primary)]">
                    {shadow ? `${shadow.age_a_s} วิ` : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--text-muted)]">เลขแพ็กเก็ต (seq_a)</dt>
                  <dd className="font-mono-data tabular-nums font-semibold text-[var(--text-primary)]">
                    {shadow ? shadow.seq_a : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--text-muted)]">PDR (pdr_a)</dt>
                  <dd className="font-mono-data tabular-nums font-semibold text-[var(--text-primary)]">
                    {shadow ? `${shadow.pdr_a.toFixed(1)}%` : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--text-muted)]">ส่งพลาด (tx_fail_a)</dt>
                  <dd className="font-mono-data tabular-nums font-semibold text-[var(--text-primary)]">
                    {shadow ? shadow.tx_fail_a : '—'}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Node B */}
            <div className="surface-inset p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Node B · ข้างตู้เย็น
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    MPU6050 สั่นสะเทือน, Reed ISR
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-semibold ${nodeBStatus.badge} ${nodeBStatus.text}`}
                >
                  <span className={`h-2 w-2 rounded-full ${nodeBStatus.dot}`} />
                  {nodeBStatus.label}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div>
                  <dt className="text-[var(--text-muted)]">ล่าสุด (age_b_s)</dt>
                  <dd className="font-mono-data tabular-nums font-semibold text-[var(--text-primary)]">
                    {shadow ? `${shadow.age_b_s} วิ` : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--text-muted)]">เลขแพ็กเก็ต (seq_b)</dt>
                  <dd className="font-mono-data tabular-nums font-semibold text-[var(--text-primary)]">
                    {shadow ? shadow.seq_b : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--text-muted)]">PDR (pdr_b)</dt>
                  <dd className="font-mono-data tabular-nums font-semibold text-[var(--text-primary)]">
                    {shadow ? `${shadow.pdr_b.toFixed(1)}%` : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--text-muted)]">ส่งพลาด (tx_fail_b)</dt>
                  <dd className="font-mono-data tabular-nums font-semibold text-[var(--text-primary)]">
                    {shadow ? shadow.tx_fail_b : '—'}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {/* Gateway & Latency Diagnostics Table */}
          <div className="grid grid-cols-2 gap-3 border-t border-[var(--border-hairline)] pt-3 text-xs sm:grid-cols-4">
            <div>
              <p className="text-[var(--text-muted)]">Wi-Fi RSSI</p>
              <p className="font-mono-data tabular-nums mt-0.5 font-semibold text-[var(--text-primary)]">
                {shadow ? `${shadow.rssi} dBm` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[var(--text-muted)]">Gateway Uptime</p>
              <p className="font-mono-data tabular-nums mt-0.5 font-semibold text-[var(--text-primary)]">
                {shadow ? formatUptime(shadow.uptime_s) : '—'}
              </p>
            </div>
            <div>
              <p className="text-[var(--text-muted)]">Firmware / Buffer</p>
              <p className="font-mono-data tabular-nums mt-0.5 font-semibold text-[var(--text-primary)]">
                {shadow ? `${shadow.fw} · ${shadow.buf}` : '—'}
              </p>
            </div>
            <div>
              <p className="text-[var(--text-muted)]">Latency min / mean / max</p>
              <p className="font-mono-data tabular-nums mt-0.5 font-semibold text-[var(--text-primary)]">
                {latencyStats.samples > 0
                  ? `${latencyStats.minMs} / ${latencyStats.meanMs} / ${latencyStats.maxMs} ms`
                  : '—'}
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
