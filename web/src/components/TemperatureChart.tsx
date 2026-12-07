import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  DoorInterval,
  HistoryPoint,
  HistoryRange,
} from '../types/fridge';
import { FOOD_TEMP_ALERT_C } from '../domain/deriveStatus';

interface TemperatureChartProps {
  points: HistoryPoint[];
  doorIntervals: DoorInterval[];
  range: HistoryRange;
  onRangeChange: (range: HistoryRange) => void;
  sourceNote?: string;
}

const RANGES: Array<{ value: HistoryRange; label: string }> = [
  { value: '1h', label: '1 ชม.' },
  { value: '6h', label: '6 ชม.' },
  { value: '24h', label: '24 ชม.' },
];

function formatAxisTime(ts: number, range: HistoryRange): string {
  const date = new Date(ts);
  if (range === '24h') {
    return date.toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
  return date.toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function TemperatureChart({
  points,
  doorIntervals,
  range,
  onRangeChange,
  sourceNote,
}: TemperatureChartProps) {
  const temps = points
    .flatMap((p) => [p.t_food, p.t_air])
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const yMin = temps.length ? Math.min(0, Math.floor(Math.min(...temps) - 1)) : 0;
  const yMax = temps.length ? Math.max(11, Math.ceil(Math.max(...temps) + 1.5)) : 12;

  return (
    <section
      aria-labelledby="temp-chart-heading"
      className="surface-panel flex h-full flex-col p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id="temp-chart-heading"
            className="text-base font-semibold text-[var(--text-primary)] sm:text-lg"
          >
            กราฟอุณหภูมิย้อนหลัง (t_food &amp; t_air)
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            แถบสีแดง &gt; {FOOD_TEMP_ALERT_C.toFixed(1)}°C (โซนอันตราย) · แถบสีเหลืองอำพัน = ช่วงประตูเปิด
          </p>
        </div>

        <div
          className="inline-flex rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1"
          role="group"
          aria-label="เลือกช่วงเวลาย้อนหลัง"
        >
          {RANGES.map((opt) => {
            const active = range === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onRangeChange(opt.value)}
                aria-pressed={active}
                className={`min-h-[44px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Legend */}
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[var(--text-secondary)]">
        <span className="inline-flex items-center gap-2">
          <span className="h-0.5 w-4 rounded bg-[var(--accent)]" aria-hidden="true" />
          อุณหภูมิอาหาร (t_food)
        </span>
        <span className="inline-flex items-center gap-2">
          <span
            className="h-0.5 w-4 border-t-2 border-dashed border-[var(--text-muted)]"
            aria-hidden="true"
          />
          อุณหภูมิอากาศ (t_air)
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="h-2.5 w-3 rounded-xs bg-[var(--warn-soft)] border border-[var(--warn-border)]" aria-hidden="true" />
          ช่วงประตูเปิด
        </span>
      </div>

      <div className="mt-4 h-[250px] w-full flex-1 sm:h-[280px] lg:min-h-[300px]">
        {points.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-[10px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] px-4 text-center text-sm text-[var(--text-secondary)]">
            ยังไม่มีข้อมูลกราฟในช่วงเวลานี้ ระบบกำลังสะสมข้อมูลจากแพ็กเก็ตที่เข้ามา
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={points}
              margin={{ top: 8, right: 8, left: -14, bottom: 0 }}
            >
              <CartesianGrid
                stroke="var(--border-hairline)"
                strokeDasharray="3 3"
                vertical={false}
              />

              {/* Danger Band >= 8 C */}
              <ReferenceArea
                y1={8}
                y2={yMax}
                fill="var(--alert)"
                fillOpacity={0.09}
                ifOverflow="extendDomain"
              />
              <ReferenceLine
                y={FOOD_TEMP_ALERT_C}
                stroke="var(--alert)"
                strokeDasharray="4 4"
                strokeWidth={1.2}
                label={{
                  value: `${FOOD_TEMP_ALERT_C}°C`,
                  position: 'insideTopRight',
                  fill: 'var(--alert)',
                  fontSize: 11,
                }}
              />

              {/* Door-open shaded periods */}
              {doorIntervals.map((interval, idx) => (
                <ReferenceArea
                  key={`${interval.startTs}-${idx}`}
                  x1={interval.startTs}
                  x2={interval.endTs}
                  fill="var(--warn)"
                  fillOpacity={0.18}
                  ifOverflow="hidden"
                />
              ))}

              <XAxis
                dataKey="ts"
                type="number"
                domain={['dataMin', 'dataMax']}
                scale="time"
                tickFormatter={(val: number) => formatAxisTime(val, range)}
                tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                axisLine={{ stroke: 'var(--border-hairline)' }}
                tickLine={false}
                minTickGap={32}
              />
              <YAxis
                domain={[yMin, yMax]}
                tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                unit="°"
              />

              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const pt = payload[0].payload as HistoryPoint;
                  return (
                    <div className="rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs shadow-md">
                      <p className="font-mono-data tabular-nums font-semibold text-[var(--text-primary)]">
                        {new Date(pt.ts).toLocaleTimeString('th-TH', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                          hour12: false,
                        })}
                      </p>
                      <div className="mt-1 space-y-0.5 tabular-nums">
                        <p className="text-[var(--accent)]">
                          t_food: {pt.t_food !== null ? `${pt.t_food.toFixed(1)} °C` : '—'}
                        </p>
                        <p className="text-[var(--text-secondary)]">
                          t_air: {pt.t_air !== null ? `${pt.t_air.toFixed(1)} °C` : '—'}
                        </p>
                        <p className={pt.door === 1 ? 'text-[var(--warn)] font-medium' : 'text-[var(--text-muted)]'}>
                          ประตู: {pt.door === 1 ? 'เปิด' : 'ปิด'} · คอมฯ:{' '}
                          {pt.comp === 1 ? 'ทำงาน' : 'พัก'}
                        </p>
                      </div>
                    </div>
                  );
                }}
              />

              <Line
                type="monotone"
                dataKey="t_air"
                name="t_air"
                stroke="var(--text-muted)"
                strokeWidth={1.75}
                strokeDasharray="4 3"
                dot={false}
                isAnimationActive={false}
                connectNulls
              />
              <Line
                type="monotone"
                dataKey="t_food"
                name="t_food"
                stroke="var(--accent)"
                strokeWidth={2.5}
                dot={false}
                isAnimationActive={false}
                connectNulls
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>

      {sourceNote && (
        <p className="mt-2.5 text-xs text-[var(--text-muted)]">{sourceNote}</p>
      )}
    </section>
  );
}
