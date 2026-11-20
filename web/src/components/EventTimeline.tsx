import {
  BellRing,
  DoorClosed,
  DoorOpen,
  Fan,
  Info,
} from 'lucide-react';
import { formatClockTime, formatCompactDuration } from '../domain/deriveStatus';
import type { FridgeEvent } from '../types/fridge';

interface EventTimelineProps {
  events: FridgeEvent[];
}

export function EventTimeline({ events }: EventTimelineProps) {
  return (
    <section
      aria-labelledby="timeline-heading"
      className="surface-panel flex h-full flex-col p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="timeline-heading"
          className="text-base font-semibold text-[var(--text-primary)] sm:text-lg"
        >
          ไทม์ไลน์เหตุการณ์ล่าสุด
        </h2>
        <span className="tabular-nums text-xs font-medium text-[var(--text-muted)]">
          {events.length} / 20 รายการ
        </span>
      </div>

      {events.length === 0 ? (
        <div className="mt-3 rounded-[10px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] px-4 py-6 text-center text-sm text-[var(--text-secondary)]">
          ยังไม่มีเหตุการณ์ใหม่ (การเปิด-ปิดประตู, Alert, หรือคำสั่งพัดลมจะแสดงที่นี่ทันที)
        </div>
      ) : (
        <ul className="mt-3 max-h-[360px] flex-1 divide-y divide-[var(--border-hairline)] overflow-y-auto pr-1">
          {events.map((ev) => {
            const meta = (() => {
              switch (ev.ev) {
                case 'door_open':
                  return {
                    icon: DoorOpen,
                    badge: 'bg-[var(--warn-soft)] text-[var(--warn)] border-[var(--warn-border)]',
                    title: 'เปิดประตูตู้เย็น',
                    detail: ev.node ? `Node ${ev.node}` : undefined,
                  };
                case 'door_close':
                  return {
                    icon: DoorClosed,
                    badge: 'bg-[var(--ok-soft)] text-[var(--ok)] border-[var(--ok-border)]',
                    title: 'ปิดประตูตู้เย็น',
                    detail:
                      ev.duration_s !== undefined
                        ? `เปิดค้าง ${formatCompactDuration(ev.duration_s)}`
                        : ev.node
                          ? `Node ${ev.node}`
                          : undefined,
                  };
                case 'alert':
                  return {
                    icon: BellRing,
                    badge: 'bg-[var(--alert-soft)] text-[var(--alert)] border-[var(--alert-border)]',
                    title: ev.code ? `แจ้งเตือน: ${ev.code}` : 'แจ้งเตือนระบบ',
                    detail: ev.msg,
                  };
                case 'fan_cmd':
                  return {
                    icon: Fan,
                    badge: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--border-hairline)]',
                    title: ev.fan === 1 ? 'สั่งเปิดพัดลม' : 'สั่งปิดพัดลม',
                    detail: ev.msg,
                  };
                default:
                  return {
                    icon: Info,
                    badge: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-hairline)]',
                    title: ev.code || 'เหตุการณ์ระบบ',
                    detail: ev.msg,
                  };
              }
            })();

            const Icon = meta.icon;

            return (
              <li
                key={ev.id}
                className="flex items-start justify-between gap-3 py-2.5 first:pt-1 last:pb-0"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border ${meta.badge}`}
                    aria-hidden="true"
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--text-primary)]">
                      {meta.title}
                    </p>
                    {(meta.detail || ev.seq !== undefined) && (
                      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        {meta.detail}
                        {meta.detail && ev.seq !== undefined ? ' · ' : ''}
                        {ev.seq !== undefined && (
                          <span className="font-mono-data tabular-nums">
                            seq={ev.seq}
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                </div>
                <time className="font-mono-data tabular-nums shrink-0 text-xs text-[var(--text-muted)]">
                  {formatClockTime(ev.ts)}
                </time>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
