import { BrainCircuit, Droplets, Home, UserCheck } from 'lucide-react';
import { formatCompactDuration, formatTemp } from '../domain/deriveStatus';
import type { FridgeShadow } from '../types/fridge';

interface AiAndAmbientStripProps {
  shadow: FridgeShadow | null;
}

export function AiAndAmbientStrip({ shadow }: AiAndAmbientStripProps) {
  const pred = shadow?.pred_recovery_s ?? -1;
  const aiReady = pred >= 0;

  return (
    <section
      aria-label="การพยากรณ์ AI และสภาพแวดล้อมห้อง"
      className="surface-panel grid grid-cols-1 divide-y divide-[var(--border-hairline)] sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x"
    >
      {/* AI Recovery Prediction */}
      <div className="flex items-center justify-between gap-3 px-4 py-3.5 sm:border-b sm:border-r sm:border-[var(--border-hairline)] lg:border-b-0 lg:border-r-0">
        <div className="flex min-w-0 items-center gap-3">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--accent)]"
            aria-hidden="true"
          >
            <BrainCircuit className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-[var(--text-secondary)]">
              คาดการณ์คืนความเย็น (AI)
            </p>
            <p className="mt-0.5 truncate text-sm font-semibold text-[var(--text-primary)]">
              {aiReady ? formatCompactDuration(pred) : 'ยังไม่เปิดใช้โมเดล'}
            </p>
          </div>
        </div>

        <span
          className={`tabular-nums inline-flex min-h-[26px] shrink-0 items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-semibold ${
            aiReady
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
          }`}
          title="pred_recovery_s = -1 หมายถึงยังไม่ได้เปิดใช้โมเดล Phase 2"
        >
          {aiReady ? 'AI Live' : 'Phase 2'}
        </span>
      </div>

      {/* Room Temperature */}
      <div className="flex items-center gap-3 px-4 py-3.5 sm:border-b sm:border-[var(--border-hairline)] lg:border-b-0">
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--accent)]"
          aria-hidden="true"
        >
          <Home className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="whitespace-nowrap text-xs font-medium text-[var(--text-secondary)]">
            อุณหภูมิห้อง (room_t)
          </p>
          <p className="tabular-nums mt-0.5 text-base font-semibold text-[var(--text-primary)]">
            {formatTemp(shadow?.room_t ?? null)} °C
          </p>
        </div>
      </div>

      {/* Room Humidity */}
      <div className="flex items-center gap-3 px-4 py-3.5 sm:border-r sm:border-[var(--border-hairline)] lg:border-r-0">
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--accent)]"
          aria-hidden="true"
        >
          <Droplets className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="whitespace-nowrap text-xs font-medium text-[var(--text-secondary)]">
            ความชื้นห้อง (room_h)
          </p>
          <p className="tabular-nums mt-0.5 text-base font-semibold text-[var(--text-primary)]">
            {shadow?.room_h !== null && shadow?.room_h !== undefined
              ? `${shadow.room_h.toFixed(0)} %`
              : '—'}
          </p>
        </div>
      </div>

      {/* Person near (PIR) */}
      <div className="flex items-center gap-3 px-4 py-3.5">
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] ${
            shadow?.pir === 1 ? 'text-[var(--warn)]' : 'text-[var(--text-muted)]'
          }`}
          aria-hidden="true"
        >
          <UserCheck className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="whitespace-nowrap text-xs font-medium text-[var(--text-secondary)]">
            คนอยู่หน้าตู้ (PIR)
          </p>
          <p className="mt-0.5 text-base font-semibold text-[var(--text-primary)]">
            {shadow ? (shadow.pir === 1 ? 'พบคนหน้าตู้' : 'ไม่มี') : '—'}
          </p>
        </div>
      </div>
    </section>
  );
}
