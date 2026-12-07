import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  ShieldAlert,
  Thermometer,
  Wind,
} from 'lucide-react';
import { FOOD_TEMP_ALERT_C, formatTemp } from '../domain/deriveStatus';
import type { FridgeShadow, OverallStatusResult } from '../types/fridge';

interface StatusHeroProps {
  status: OverallStatusResult;
  shadow: FridgeShadow | null;
  flashKey: number;
}

export function StatusHero({ status, shadow, flashKey }: StatusHeroProps) {
  const palette = (() => {
    switch (status.state) {
      case 'OK':
        return {
          container:
            'border-[var(--ok-border)] bg-[var(--ok-soft)] text-[var(--text-primary)]',
          badge: 'bg-[var(--ok)] text-white',
          accentText: 'text-[var(--ok)]',
          icon: CheckCircle2,
        };
      case 'WARNING':
        return {
          container:
            'border-[var(--warn-border)] bg-[var(--warn-soft)] text-[var(--text-primary)]',
          badge: 'bg-[var(--warn)] text-white',
          accentText: 'text-[var(--warn)]',
          icon: AlertTriangle,
        };
      case 'ALERT':
        return {
          container:
            'border-[var(--alert-border)] bg-[var(--alert-soft)] text-[var(--text-primary)]',
          badge: 'bg-[var(--alert)] text-white',
          accentText: 'text-[var(--alert)]',
          icon: ShieldAlert,
        };
      default:
        return {
          container:
            'border-[var(--nodata-border)] bg-[var(--nodata-soft)] text-[var(--text-primary)]',
          badge: 'bg-[var(--nodata)] text-white',
          accentText: 'text-[var(--nodata)]',
          icon: HelpCircle,
        };
    }
  })();

  const StatusIcon = palette.icon;
  const foodTempVal = shadow?.t_food ?? null;
  const foodTempOutOfRange = foodTempVal !== null && foodTempVal > FOOD_TEMP_ALERT_C;

  return (
    <section
      aria-labelledby="status-hero-heading"
      className={`rounded-[14px] border p-5 transition-colors duration-200 sm:p-6 ${palette.container}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3.5">
          <div
            className={`mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] ${palette.badge}`}
            aria-hidden="true"
          >
            <StatusIcon className="h-6 w-6" strokeWidth={2.2} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-bold tracking-wide ${palette.badge}`}
              >
                {status.state}
              </span>
              <h2
                id="status-hero-heading"
                className="text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl"
              >
                {status.headlineTh}
              </h2>
            </div>
            <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">
              {status.reasonTh}
            </p>
          </div>
        </div>
      </div>

      {/* Primary Temperature Readouts: t_food (primary) and t_air */}
      <div
        key={flashKey}
        className="animate-packet-flash mt-5 grid grid-cols-2 gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
      >
        <div className="min-w-0 border-r border-[var(--border-hairline)] pr-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
            <Thermometer
              className={`h-4 w-4 shrink-0 ${
                foodTempOutOfRange ? 'text-[var(--alert)]' : 'text-[var(--accent)]'
              }`}
              aria-hidden="true"
            />
            <span className="whitespace-nowrap">อาหาร (t_food)</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-1">
            <span
              className={`tabular-nums text-3xl font-bold tracking-tight sm:text-4xl ${
                foodTempOutOfRange
                  ? 'text-[var(--alert)]'
                  : 'text-[var(--text-primary)]'
              }`}
            >
              {formatTemp(shadow?.t_food ?? null)}
            </span>
            <span className="text-base font-medium text-[var(--text-secondary)]">
              °C
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            ปลอดภัย ≤ 6°C · อันตราย &gt; {FOOD_TEMP_ALERT_C}°C
          </p>
        </div>

        <div className="min-w-0 pl-1 sm:pl-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
            <Wind className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <span className="whitespace-nowrap">อากาศ (t_air)</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-1">
            <span className="tabular-nums text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-4xl">
              {formatTemp(shadow?.t_air ?? null)}
            </span>
            <span className="text-base font-medium text-[var(--text-secondary)]">
              °C
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            เซ็นเซอร์แสงในตู้: {shadow?.light === 1 ? 'สว่าง (เปิด)' : 'มืด (ปิด)'}
          </p>
        </div>
      </div>
    </section>
  );
}
