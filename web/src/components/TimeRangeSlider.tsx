interface TimeRangeSliderProps {
  /** Earliest selectable time (ms). */
  min: number;
  /** Latest selectable time (ms). */
  max: number;
  /** Snap size in ms. */
  step: number;
  /** Smallest allowed selection in ms. */
  minSpan: number;
  value: [number, number];
  onChange: (next: [number, number]) => void;
  /** Enter on a thumb confirms the selection. */
  onCommit?: () => void;
  format: (ms: number) => string;
}

/**
 * Two-thumb slider for picking a time window: two native range inputs laid over
 * one track, so each thumb keeps keyboard and screen-reader support.
 */
export function TimeRangeSlider({ min, max, step, minSpan, value, onChange, onCommit, format }: TimeRangeSliderProps) {
  const [from, to] = value;
  const span = max - min || 1;
  const pct = (v: number) => ((v - min) / span) * 100;
  // When both thumbs sit at the right end, the start thumb must be on top or it can't be dragged back.
  const startOnTop = from > min + span / 2;

  return (
    <div className="time-range relative h-11">
      <div
        className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[var(--bg-subtle)]"
        aria-hidden="true"
      />
      <div
        className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[var(--accent)]"
        style={{ left: `${pct(from)}%`, width: `${pct(to) - pct(from)}%` }}
        aria-hidden="true"
      />
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={from}
        style={{ zIndex: startOnTop ? 3 : 2 }}
        aria-label="เวลาเริ่มต้น"
        aria-valuetext={format(from)}
        onKeyDown={(e) => e.key === 'Enter' && onCommit?.()}
        onChange={(e) => onChange([Math.min(Number(e.target.value), to - minSpan), to])}
      />
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={to}
        style={{ zIndex: startOnTop ? 2 : 3 }}
        aria-label="เวลาสิ้นสุด"
        aria-valuetext={format(to)}
        onKeyDown={(e) => e.key === 'Enter' && onCommit?.()}
        onChange={(e) => onChange([from, Math.max(Number(e.target.value), from + minSpan)])}
      />
    </div>
  );
}
