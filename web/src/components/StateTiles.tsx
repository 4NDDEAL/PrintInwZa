import { Check, Cpu, DoorClosed, DoorOpen, Fan, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatCompactDuration } from '../domain/deriveStatus';
import type { BinaryFlag, FanCommand, FridgeShadow } from '../types/fridge';

interface StateTilesProps {
  shadow: FridgeShadow | null;
  doorClosedSinceMs: number | null;
  compStateSinceMs: number | null;
  onSendFanCommand: (cmd: FanCommand) => Promise<void>;
  disabled?: boolean;
}

const FAN_DURATIONS = [
  { seconds: 30, label: '30 วิ' },
  { seconds: 120, label: '2 น.' },
  { seconds: 300, label: '5 น.' },
] as const;

export function StateTiles({
  shadow,
  doorClosedSinceMs,
  compStateSinceMs,
  onSendFanCommand,
  disabled = false,
}: StateTilesProps) {
  const [selectedDurationS, setSelectedDurationS] = useState<number>(30);
  const [pendingTarget, setPendingTarget] = useState<BinaryFlag | null>(null);
  const [confirmedMsg, setConfirmedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Confirm fan command from the next incoming shadow `fan` value
  useEffect(() => {
    if (pendingTarget === null || !shadow) return;
    if (shadow.fan === pendingTarget) {
      setPendingTarget(null);
      setErrorMsg(null);
      setConfirmedMsg(
        pendingTarget === 1 ? 'ยืนยันเปิดพัดลมแล้ว' : 'ยืนยันปิดพัดลมแล้ว',
      );
      const timer = window.setTimeout(() => setConfirmedMsg(null), 3500);
      return () => window.clearTimeout(timer);
    }
  }, [pendingTarget, shadow]);

  // Safety timeout if gateway doesn't reflect command in shadow within 8 s
  useEffect(() => {
    if (pendingTarget === null) return;
    const timer = window.setTimeout(() => {
      setPendingTarget(null);
      setErrorMsg('ยังไม่ได้รับการยืนยันจาก Shadow ลองส่งอีกครั้ง');
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [pendingTarget]);

  const handleFanToggle = async () => {
    if (!shadow || pendingTarget !== null || disabled) return;
    const targetFan: BinaryFlag = shadow.fan === 1 ? 0 : 1;
    const duration = targetFan === 1 ? selectedDurationS : 0;

    setErrorMsg(null);
    setConfirmedMsg(null);
    setPendingTarget(targetFan);
    try {
      await onSendFanCommand({ fan: targetFan, duration_s: duration });
    } catch (err) {
      setPendingTarget(null);
      setErrorMsg(
        err instanceof Error ? err.message : 'ส่งคำสั่งพัดลมไม่สำเร็จ',
      );
    }
  };

  const doorOpen = shadow?.door === 1;
  const doorDurationText = shadow
    ? doorOpen
      ? `เปิดมาแล้ว ${formatCompactDuration(shadow.door_open_s)}`
      : doorClosedSinceMs
        ? `ปิดมาแล้ว ${formatCompactDuration((nowMs - doorClosedSinceMs) / 1000)}`
        : 'ประตูปิดสนิท'
    : 'รอข้อมูล';

  const compOn = shadow?.comp === 1;
  const vibAvailable = shadow?.vib != null && Number.isFinite(shadow.vib);
  const compDurationText = shadow && !vibAvailable
    ? 'ตรวจสายและไฟเลี้ยง MPU6050'
    : shadow
    ? compStateSinceMs
      ? `${compOn ? 'ทำงานมาแล้ว' : 'พักมาแล้ว'} ${formatCompactDuration(
          (nowMs - compStateSinceMs) / 1000,
        )}`
      : compOn
        ? 'กำลังทำความเย็น'
        : 'พักรอบ'
    : 'รอข้อมูล';

  const fanOn = shadow?.fan === 1;
  const isPending = pendingTarget !== null;

  return (
    <section aria-label="สถานะอุปกรณ์หลัก">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {/* Door Tile */}
        <div
          className={`surface-panel flex flex-col justify-between p-4 ${
            doorOpen ? 'border-[var(--warn-border)] bg-[var(--warn-soft)]' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              ประตู (Door)
            </span>
            {doorOpen ? (
              <DoorOpen className="h-4 w-4 shrink-0 text-[var(--warn)]" aria-hidden="true" />
            ) : (
              <DoorClosed className="h-4 w-4 shrink-0 text-[var(--ok)]" aria-hidden="true" />
            )}
          </div>
          <div className="mt-3">
            <p
              className={`text-lg font-bold tracking-tight ${
                doorOpen ? 'text-[var(--warn)]' : 'text-[var(--text-primary)]'
              }`}
            >
              {shadow ? (doorOpen ? 'เปิดอยู่' : 'ปิดอยู่') : '—'}
            </p>
            <p className="tabular-nums mt-0.5 text-xs text-[var(--text-secondary)]">
              {doorDurationText}
            </p>
          </div>
        </div>

        {/* Compressor Tile */}
        <div className="surface-panel flex flex-col justify-between p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              คอมเพรสเซอร์
            </span>
            <Cpu
              className={`h-4 w-4 shrink-0 ${
                compOn ? 'text-[var(--ok)]' : 'text-[var(--text-muted)]'
              }`}
              aria-hidden="true"
            />
          </div>
          <div className="mt-3">
            <p className="text-lg font-bold tracking-tight text-[var(--text-primary)]">
              {shadow ? (vibAvailable ? (compOn ? 'กำลังทำงาน' : 'พักเครื่อง') : 'อ่านแรงสั่นไม่ได้') : '—'}
            </p>
            <p className="tabular-nums mt-0.5 text-xs text-[var(--text-secondary)]">
              {compDurationText}
            </p>
            {shadow && (
              <p className="font-mono-data tabular-nums mt-1 text-xs text-[var(--text-muted)]">
                {vibAvailable ? `vib ${shadow.vib!.toFixed(3)} g` : 'vib — (ไม่มีข้อมูล)'}
              </p>
            )}
          </div>
        </div>

        {/* Fan + Control Tile */}
        <div className="surface-panel col-span-2 flex flex-col justify-between p-4 sm:col-span-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              พัดลม (Fan)
            </span>
            <Fan
              className={`h-4 w-4 shrink-0 ${
                fanOn ? 'text-[var(--accent)] animate-spin' : 'text-[var(--text-muted)]'
              }`}
              aria-hidden="true"
            />
          </div>

          <div className="mt-2.5">
            <p className="text-lg font-bold tracking-tight text-[var(--text-primary)]">
              {shadow ? (fanOn ? 'กำลังหมุน' : 'ปิดอยู่') : '—'}
            </p>

            {/* Duration picker when turning fan ON */}
            {!fanOn && (
              <div
                className="mt-2 grid grid-cols-3 gap-1"
                role="group"
                aria-label="เลือกระยะเวลาเปิดพัดลม"
              >
                {FAN_DURATIONS.map((opt) => {
                  const active = selectedDurationS === opt.seconds;
                  return (
                    <button
                      key={opt.seconds}
                      type="button"
                      disabled={isPending || disabled}
                      onClick={() => setSelectedDurationS(opt.seconds)}
                      className={`min-h-[44px] whitespace-nowrap rounded-lg border px-1.5 text-xs font-medium transition-colors ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              disabled={!shadow || isPending || disabled}
              onClick={() => void handleFanToggle()}
              className={`mt-2.5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] px-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                fanOn
                  ? 'border border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                  : 'bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]'
              }`}
            >
              {isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  กำลังส่งคำสั่ง…
                </>
              ) : fanOn ? (
                'ปิดพัดลม'
              ) : (
                `เปิดพัดลม (${
                  FAN_DURATIONS.find((d) => d.seconds === selectedDurationS)?.label ??
                  `${selectedDurationS} วิ`
                })`
              )}
            </button>

            {confirmedMsg && (
              <p
                className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-[var(--ok)]"
                role="status"
              >
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {confirmedMsg}
              </p>
            )}
            {errorMsg && (
              <p className="mt-2 text-xs font-medium text-[var(--alert)]" role="alert">
                {errorMsg}
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
