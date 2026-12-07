import { AlertTriangle, Check, FileUp, Loader2, RotateCcw } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TimeRangeSlider } from './TimeRangeSlider';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  SENSORS,
  SENSOR_GROUPS,
  buildRangeCsv,
  computeSensorStats,
  downsampleSeries,
  parseReadingsCsv,
  rowsInRange,
  sensorSeries,
  summarizeDay,
  type DayRow,
  type SensorDef,
  type SensorStats,
  type SeriesPoint,
} from '../data/sensorDay';

/**
 * Points drawn per chart. A chart is ~600 px wide, so more points add no detail;
 * downsampling keeps each bucket's spikes, so short door pulses still show.
 */
const MAX_POINTS_PER_CHART = 800;

/** True once the element has come near the viewport; stays true after that. */
function useNearViewport<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: '300px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return [ref, near];
}

/** The readings CSV exported from this app on 7 Dec 2026, shipped in public/data. */
const DEFAULT_FILE = 'smart-fridge-guard-2026-12-07.csv';
const DEFAULT_URL = `${import.meta.env.BASE_URL}data/${DEFAULT_FILE}`;

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ok'; rows: DayRow[]; fileName: string };

const timeFmt = (ms: number) =>
  new Date(ms).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false });
const timeFmtSec = (ms: number) =>
  new Date(ms).toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
const dateFmt = (ms: number) =>
  new Date(ms).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
const durationFmt = (ms: number) => {
  const min = Math.round(ms / 60_000);
  const h = Math.floor(min / 60);
  return h > 0 ? `${h} ชม. ${min % 60} นาที` : `${min} นาที`;
};
/** The slider snaps to whole minutes, and a window is at least 5 minutes long. */
const RANGE_STEP_MS = 60_000;
const MIN_RANGE_MS = 5 * 60_000;
/** Round axis bounds and ticks (steps of 1, 2 or 5 × 10^n) around [lo, hi]. */
function niceAxis(lo: number, hi: number): { domain: [number, number]; ticks: number[] } {
  const span = hi - lo || Math.abs(hi) || 1;
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  let start = Math.floor(lo / step) * step;
  let end = Math.ceil(hi / step) * step;
  if (start === end) {
    start -= step;
    end += step;
  }
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  return { domain: [start, end], ticks };
}

const numFmt = (v: number | null) =>
  v === null ? '–' : v.toLocaleString('en-US', { maximumFractionDigits: 3 });

interface SensorChartProps {
  def: SensorDef;
  stats: SensorStats | undefined;
  rows: DayRow[];
  xDomain: [number, number];
}

const SensorChart = memo(function SensorChart({ def, stats, rows, xDomain }: SensorChartProps) {
  const hasData = stats?.min !== null && stats?.min !== undefined;
  const [boxRef, near] = useNearViewport<HTMLDivElement>();
  const points: SeriesPoint[] = useMemo(
    () => (near ? downsampleSeries(sensorSeries(rows, def), MAX_POINTS_PER_CHART) : []),
    [near, rows, def],
  );

  let yDomain: [number, number];
  let yTicks: number[] | undefined;
  if (def.binary) {
    yDomain = [0, 1];
    yTicks = [0, 1];
  } else if (def.log) {
    yDomain = [0.0005, 0.3];
    yTicks = [0.001, 0.01, 0.1];
  } else {
    const lo = stats?.min ?? 0;
    const hi = stats?.max ?? 1;
    ({ domain: yDomain, ticks: yTicks } = niceAxis(lo, hi));
  }

  return (
    <div className="surface-panel flex flex-col p-3 sm:p-4" id={`sensor-${def.key}`}>
      <div className="mb-2 flex items-start justify-between gap-3">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">{def.label}</h3>
        {def.unit && (
          <span className="shrink-0 text-xs text-[var(--text-muted)]">{def.unit}</span>
        )}
      </div>
      {hasData && stats && (
        <p className="font-mono-data tabular-nums mb-2 text-xs text-[var(--text-secondary)]">
          ต่ำสุด {numFmt(stats.min)} · เฉลี่ย {numFmt(stats.mean)} · สูงสุด {numFmt(stats.max)}
          {stats.missingPct > 0 && (
            <span className="text-[var(--warn)]"> · ว่าง {stats.missingPct}%</span>
          )}
        </p>
      )}
      <div className="h-[150px]" ref={boxRef}>
        {!hasData ? (
          <div className="flex h-full items-center justify-center text-sm text-[var(--text-muted)]">
            ไม่มีค่าของเซนเซอร์นี้ในช่วงเวลาที่เลือก
          </div>
        ) : !near ? (
          <div className="surface-inset h-full" aria-hidden="true" />
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--border-hairline)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="t"
                type="number"
                scale="time"
                domain={xDomain}
                tickFormatter={timeFmt}
                tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                stroke="var(--border-strong)"
                minTickGap={24}
              />
              <YAxis
                width={52}
                scale={def.log ? 'log' : 'auto'}
                domain={yDomain}
                ticks={yTicks}
                allowDataOverflow
                tickFormatter={(v: number) => numFmt(Math.round(v * 1000) / 1000)}
                tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                stroke="var(--border-strong)"
              />
              {def.reference && (
                <ReferenceLine
                  y={def.reference.value}
                  stroke="var(--alert)"
                  strokeDasharray="5 4"
                  label={{
                    value: def.reference.label,
                    position: 'insideTopRight',
                    fontSize: 11,
                    fill: 'var(--alert)',
                  }}
                />
              )}
              <Tooltip
                isAnimationActive={false}
                labelFormatter={(t) => timeFmtSec(Number(t))}
                formatter={(v) => [
                  v === null || v === undefined ? 'ว่าง' : `${numFmt(Number(v))} ${def.unit}`,
                  def.key,
                ]}
                contentStyle={{
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-hairline)',
                  borderRadius: 8,
                  fontSize: 12,
                }}
                labelStyle={{ color: 'var(--text-primary)', fontWeight: 600 }}
              />
              <Line
                type={def.binary ? 'stepAfter' : 'linear'}
                dataKey="v"
                stroke="var(--accent)"
                strokeWidth={1.5}
                dot={false}
                isAnimationActive={false}
                connectNulls={false}
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
});

// Memoized: App re-renders every second (clock tick, live packets), and this page
// does not depend on any of that.
export const SensorDayPage = memo(function SensorDayPage() {
  const [state, setState] = useState<LoadState>({ status: 'loading' });

  const loadText = useCallback((text: string, fileName: string) => {
    try {
      const rows = parseReadingsCsv(text);
      if (rows.length === 0) {
        setState({ status: 'error', message: `ไฟล์ ${fileName} ไม่มีข้อมูล` });
      } else {
        setState({ status: 'ok', rows, fileName });
      }
    } catch (err) {
      setState({ status: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(DEFAULT_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`โหลดไฟล์ตัวอย่างไม่ได้ (HTTP ${res.status})`);
        return res.text();
      })
      .then((text) => {
        if (!cancelled) loadText(text, DEFAULT_FILE);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({ status: 'error', message: err instanceof Error ? err.message : String(err) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [loadText]);

  const handleFile = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      setState({ status: 'loading' });
      file
        .text()
        .then((text) => loadText(text, file.name))
        .catch((err: unknown) =>
          setState({ status: 'error', message: err instanceof Error ? err.message : String(err) }),
        );
    },
    [loadText],
  );

  const rows = state.status === 'ok' ? state.rows : null;
  const summary = useMemo(() => (rows ? summarizeDay(rows) : null), [rows]);

  // Slider bounds: the file's span, widened to whole minutes so the step lands on both ends.
  const bounds = useMemo<[number, number]>(() => {
    if (summary?.startMs == null || summary.endMs == null) return [0, RANGE_STEP_MS];
    return [
      Math.floor(summary.startMs / RANGE_STEP_MS) * RANGE_STEP_MS,
      Math.ceil(summary.endMs / RANGE_STEP_MS) * RANGE_STEP_MS,
    ];
  }, [summary]);
  // null = the whole file. Reset whenever another file is loaded.
  // `range` is what the charts show; `draft` is where the slider is. The charts only
  // redraw when the user confirms the draft, so dragging never stalls the page.
  const [range, setRange] = useState<[number, number] | null>(null);
  const [draft, setDraft] = useState<[number, number] | null>(null);
  useEffect(() => {
    setRange(null);
    setDraft(null);
  }, [rows]);
  const applied = range ?? bounds;
  const selected = draft ?? applied;
  const isPending = draft !== null && (draft[0] !== applied[0] || draft[1] !== applied[1]);
  const applyDraft = useCallback(() => {
    if (draft) setRange(draft);
    setDraft(null);
  }, [draft]);
  const [deferredFrom, deferredTo] = applied;
  // Kept stable so the memoized charts redraw only when the window changes.
  const xDomain = useMemo<[number, number]>(() => [deferredFrom, deferredTo], [deferredFrom, deferredTo]);
  const visibleRows = useMemo(
    () => (rows ? rowsInRange(rows, deferredFrom, deferredTo) : []),
    [rows, deferredFrom, deferredTo],
  );
  const stats = useMemo(() => computeSensorStats(visibleRows), [visibleRows]);
  const statsByKey = useMemo(() => new Map(stats.map((s) => [s.key, s])), [stats]);
  const isFullRange = !isPending && selected[0] <= bounds[0] && selected[1] >= bounds[1];
  const exportRange = () => {
    if (!visibleRows.length) return;
    const url = URL.createObjectURL(new Blob([buildRangeCsv(visibleRows)], { type: 'text/csv;charset=utf-8' }));
    const hhmm = (ms: number) => {
      const date = new Date(ms);
      return `${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}`;
    };
    const link = document.createElement('a');
    link.href = url;
    link.download = `smart-fridge-guard-${hhmm(applied[0])}-${hhmm(applied[1])}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="surface-panel p-4 sm:p-5" aria-labelledby="day-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="day-heading" className="text-lg font-semibold text-[var(--text-primary)]">
              ข้อมูลทั้งวัน แยกทุกเซนเซอร์
            </h2>
            {summary && state.status === 'ok' ? (
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                {dateFmt(summary.startMs!)} · {timeFmt(summary.startMs!)}–{timeFmt(summary.endMs!)} น. ·{' '}
                <span className="tabular-nums">{summary.rows.toLocaleString('en-US')}</span> แถว จากไฟล์{' '}
                <span className="font-mono-data">{state.fileName}</span>
              </p>
            ) : (
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                อ่านจากไฟล์ CSV ที่ export จากปุ่ม Export CSV ของหน้าแดชบอร์ด
              </p>
            )}
          </div>
          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]">
            <FileUp size={16} aria-hidden="true" />
            เปิดไฟล์ CSV อื่น
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={handleFile} />
          </label>
        </div>

        {summary && (
          <p className="mt-3 text-xs text-[var(--text-muted)]">
            เส้นที่ขาดคือช่วงที่ไม่มีข้อมูล ({summary.gaps} ช่วง) · ไม่นับแถวที่ค่าค้าง ({summary.staleRows}{' '}
            แถวที่ ts ของ gateway ช้ากว่าเวลาที่เว็บรับตั้งแต่ 60 วินาที) · ชี้ที่กราฟเพื่อดูค่าแต่ละจุด
          </p>
        )}
      </section>

      {state.status === 'loading' && (
        <div className="surface-panel flex items-center gap-2 p-6 text-sm text-[var(--text-secondary)]">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" /> กำลังโหลดข้อมูล…
        </div>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-[var(--alert-border)] bg-[var(--alert-soft)] p-4 text-sm text-[var(--alert)]"
        >
          <AlertTriangle size={16} aria-hidden="true" /> {state.message}
        </div>
      )}

      {state.status === 'ok' && (
        <>
          <section
            className="surface-panel sticky top-2 z-20 px-4 pb-2 pt-3 sm:px-5"
            aria-labelledby="range-heading"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="range-heading" className="text-sm font-semibold text-[var(--text-primary)]">
                ช่วงเวลาที่แสดง{' '}
                <span className="font-mono-data tabular-nums text-[var(--accent)]">
                  {timeFmt(selected[0])}–{timeFmt(selected[1])} น.
                </span>{' '}
                <span className="font-normal text-[var(--text-muted)]">
                  {isPending ? (
                    <>({durationFmt(selected[1] - selected[0])} · ยังไม่ได้กดใช้)</>
                  ) : (
                    <>
                      ({durationFmt(selected[1] - selected[0])} ·{' '}
                      <span className="tabular-nums">{visibleRows.length.toLocaleString('en-US')}</span> แถว)
                    </>
                  )}
                </span>
              </h3>
              <div className="flex flex-wrap gap-2">
              {isPending && (
                <>
                  <button
                    type="button"
                    onClick={() => setDraft(null)}
                    className="inline-flex min-h-[36px] items-center rounded-lg border border-[var(--border-strong)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    onClick={applyDraft}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:opacity-90"
                  >
                    <Check size={14} aria-hidden="true" /> ใช้ช่วงนี้
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setDraft(null);
                  setRange(null);
                }}
                disabled={isFullRange}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:cursor-default disabled:opacity-40"
              >
                <RotateCcw size={14} aria-hidden="true" /> ดูทั้งหมด
              </button>
              <button
                type="button"
                onClick={exportRange}
                disabled={!visibleRows.length}
                className="inline-flex min-h-[36px] items-center rounded-lg border border-[var(--border-strong)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:cursor-default disabled:opacity-40"
              >
                Export ช่วงนี้ (CSV)
              </button>
              </div>
            </div>
            <TimeRangeSlider
              min={bounds[0]}
              max={bounds[1]}
              step={RANGE_STEP_MS}
              minSpan={MIN_RANGE_MS}
              value={selected}
              onChange={setDraft}
              onCommit={applyDraft}
              format={(ms) => `${timeFmt(ms)} น.`}
            />
            <div className="mb-2 flex flex-wrap gap-2" aria-label="เลือกช่วงเวลาด่วน">
              {[1, 3, 6].map((hours) => {
                const span = hours * 3_600_000;
                const from = Math.max(bounds[0], bounds[1] - span);
                const active = applied[0] === from && applied[1] === bounds[1];
                const disabled = !summary || summary.startMs === null || summary.endMs === null
                  || summary.endMs - summary.startMs < span;
                return (
                  <button
                    key={hours}
                    type="button"
                    disabled={disabled}
                    aria-pressed={active && !disabled}
                    onClick={() => {
                      setRange([from, bounds[1]]);
                      setDraft(null);
                    }}
                    className={`min-h-[36px] rounded-lg border px-3 text-xs font-medium disabled:cursor-default disabled:opacity-40 ${
                      active && !disabled
                        ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                        : 'border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    {hours} ชม.ล่าสุด
                  </button>
                );
              })}
            </div>
            <div className="flex justify-between text-xs text-[var(--text-muted)]" aria-hidden="true">
              <span className="tabular-nums">{timeFmt(bounds[0])}</span>
              <span className="tabular-nums">{timeFmt(bounds[1])}</span>
            </div>
          </section>

          <section className="surface-panel p-4 sm:p-5" aria-labelledby="stats-heading">
            <h3 id="stats-heading" className="mb-3 text-sm font-semibold text-[var(--text-primary)]">
              สรุปค่าทุกเซนเซอร์ (ช่วงที่เลือก)
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-left text-xs text-[var(--text-muted)]">
                    <th className="py-2 pr-3 font-medium">เซนเซอร์</th>
                    <th className="py-2 pr-3 font-medium">หน่วย</th>
                    <th className="py-2 pr-3 text-right font-medium">ต่ำสุด</th>
                    <th className="py-2 pr-3 text-right font-medium">เฉลี่ย</th>
                    <th className="py-2 pr-3 text-right font-medium">สูงสุด</th>
                    <th className="py-2 text-right font-medium">แถวที่ว่าง</th>
                  </tr>
                </thead>
                <tbody className="font-mono-data tabular-nums">
                  {SENSORS.map((def) => {
                    const s = statsByKey.get(def.key);
                    return (
                      <tr key={def.key} className="border-b border-[var(--border-hairline)] last:border-0">
                        <td className="py-1.5 pr-3">
                          <a href={`#sensor-${def.key}`} className="text-[var(--text-primary)] hover:text-[var(--accent)]">
                            {def.key}
                          </a>
                        </td>
                        <td className="py-1.5 pr-3 text-[var(--text-secondary)]">{def.unit || '0/1'}</td>
                        <td className="py-1.5 pr-3 text-right">{numFmt(s?.min ?? null)}</td>
                        <td className="py-1.5 pr-3 text-right">{numFmt(s?.mean ?? null)}</td>
                        <td className="py-1.5 pr-3 text-right">{numFmt(s?.max ?? null)}</td>
                        <td
                          className={`py-1.5 text-right ${s && s.missingPct > 0 ? 'text-[var(--warn)]' : ''}`}
                        >
                          {s ? `${s.missingPct}%` : '–'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {SENSOR_GROUPS.map((group) => (
            <section key={group.id} aria-labelledby={`group-${group.id}`}>
              <h3
                id={`group-${group.id}`}
                className="mb-2 mt-2 text-sm font-semibold uppercase tracking-wide text-[var(--text-secondary)]"
              >
                {group.label}
              </h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {SENSORS.filter((d) => d.group === group.id).map((def) => (
                  <SensorChart
                    key={def.key}
                    def={def}
                    stats={statsByKey.get(def.key)}
                    rows={visibleRows}
                    xDomain={xDomain}
                  />
                ))}
              </div>
            </section>
          ))}
        </>
      )}
    </div>
  );
});
