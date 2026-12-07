import type { MockAlertCode } from './discordWebhook';
import { STALE_SHADOW_THRESHOLD_MS } from '../domain/deriveStatus';
import { RECORD_MAX_LATENCY_MS, localSamplesToHistory } from './localLog';
import { getRecentSamples, isRecordingStoreAvailable, migrateLocalStorageLog } from './recordingStore';
import { backgroundTimeout } from './ticker';
import type {
  BinaryFlag,
  ConnectionState,
  DoorInterval,
  FanCommand,
  FridgeEvent,
  FridgeShadow,
  HistoryPoint,
  HistoryRange,
  HistoryResult,
} from '../types/fridge';

export type ShadowListener = (shadow: FridgeShadow, receivedAtMs: number) => void;
export type EventListener = (event: FridgeEvent) => void;
export type ConnectionListener = (state: ConnectionState, detail?: string) => void;

export interface MockTelemetryPatch {
  t_food?: number;
  t_air?: number;
  comp?: BinaryFlag;
  door?: BinaryFlag;
  nodeOffline?: boolean;
}

export interface FridgeClient {
  readonly isMockMode: boolean;
  readonly connectionState: ConnectionState;
  subscribe(onShadow: ShadowListener, onEvent: EventListener): () => void;
  onConnectionState(listener: ConnectionListener): () => void;
  getHistory(range: HistoryRange): Promise<HistoryResult>;
  sendCommand(cmd: FanCommand): Promise<void>;
  /** Mock-only helpers for interactive verification and manual signal testing */
  triggerMockDoorToggle?: () => void;
  triggerMockAlertTest?: () => void;
  triggerMockScenario?: (scenario: MockAlertCode | 'RESET') => FridgeShadow;
  setMockTelemetry?: (patch: MockTelemetryPatch) => void;
  pushMockPacket?: () => void;
  getMockAutoCycle?: () => boolean;
  setMockAutoCycle?: (enabled: boolean) => void;
  logMockEvent?: (msg: string, code?: string) => void;
}

export type DataSourceMode = 'mock' | 'cloud';

export interface BlynkConfig {
  server: string;
  token: string;
}

const RUNTIME_BLYNK_KEY = 'sfg-blynk-config';
const DATA_MODE_STORAGE_KEY = 'sfg-data-mode';

export function isValidBlynkServer(server: string): boolean {
  return /^(?:[a-z0-9-]+\.)?blynk\.cloud$/.test(server);
}

function isValidConfig(cfg: Partial<BlynkConfig> | null): cfg is BlynkConfig {
  return !!cfg && isValidBlynkServer(cfg.server ?? '') && !!cfg.token?.trim() && !cfg.token.startsWith('YOUR_');
}

export function readEnvBlynkConfig(): BlynkConfig | null {
  const cfg = {
    server: (import.meta.env.VITE_BLYNK_SERVER ?? 'blynk.cloud').trim(),
    token: (import.meta.env.VITE_BLYNK_AUTH_TOKEN ?? '').trim(),
  };
  return isValidConfig(cfg) ? cfg : null;
}

export function readSavedBlynkConfig(): BlynkConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const cfg = JSON.parse(window.sessionStorage.getItem(RUNTIME_BLYNK_KEY) ?? 'null') as BlynkConfig | null;
    return isValidConfig(cfg) ? cfg : null;
  } catch { return null; }
}

export function readBlynkConfig(): BlynkConfig | null {
  return readEnvBlynkConfig() ?? readSavedBlynkConfig();
}

export function saveBlynkConfig(config: BlynkConfig): void {
  if (!isValidConfig(config)) throw new Error('Blynk server หรือ Auth Token ไม่ถูกต้อง');
  window.sessionStorage.setItem(RUNTIME_BLYNK_KEY, JSON.stringify(config));
}

export function clearSavedBlynkConfig(): void {
  window.sessionStorage.removeItem(RUNTIME_BLYNK_KEY);
}

export function resolveInitialDataMode(): DataSourceMode {
  const config = readBlynkConfig();
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const mockParam = params.get('mock');
    if (mockParam === '1' || mockParam === 'true') return 'mock';
    if (mockParam === '0' || mockParam === 'false') return 'cloud';

    try {
      const saved = window.localStorage.getItem(DATA_MODE_STORAGE_KEY);
      if (saved === 'mock' || saved === 'cloud') return saved;
    } catch {
      // Ignore storage errors
    }
  }
  if (import.meta.env.VITE_MOCK === '1') return 'mock';
  return config ? 'cloud' : 'mock';
}

export function persistDataMode(mode: DataSourceMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DATA_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

function toBinary(v: unknown, fallback: BinaryFlag = 0): BinaryFlag {
  if (v === 1 || v === true || v === '1') return 1;
  if (v === 0 || v === false || v === '0') return 0;
  return fallback;
}

function toNum(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function normalizeShadow(raw: Record<string, unknown>, prev: FridgeShadow | null): FridgeShadow {
  const d =
    raw.data && typeof raw.data === 'object'
      ? (raw.data as Record<string, unknown>)
      : raw;

  return {
    t_air: d.t_air !== undefined ? toNullableNum(d.t_air) : (prev?.t_air ?? null),
    t_food: d.t_food !== undefined ? toNullableNum(d.t_food) : (prev?.t_food ?? null),
    light: d.light !== undefined ? toBinary(d.light) : (prev?.light ?? 0),
    door: d.door !== undefined ? toBinary(d.door) : (prev?.door ?? 0),
    door_open_s: toNum(d.door_open_s, prev?.door_open_s ?? 0),
    vib: d.vib !== undefined ? toNullableNum(d.vib) : (prev?.vib ?? null),
    comp: d.comp !== undefined ? toBinary(d.comp) : (prev?.comp ?? 0),
    fan: d.fan !== undefined ? toBinary(d.fan) : (prev?.fan ?? 0),
    room_t: d.room_t !== undefined ? toNullableNum(d.room_t) : (prev?.room_t ?? null),
    room_h: d.room_h !== undefined ? toNullableNum(d.room_h) : (prev?.room_h ?? null),
    pir: d.pir !== undefined ? toBinary(d.pir) : (prev?.pir ?? 0),
    pred_recovery_s: toNum(d.pred_recovery_s, prev?.pred_recovery_s ?? -1),
    anomaly: toNum(d.anomaly, prev?.anomaly ?? 0),
    alert: typeof d.alert === 'string' ? d.alert : (prev?.alert ?? ''),
    seq_a: toNum(d.seq_a, prev?.seq_a ?? 0),
    seq_b: toNum(d.seq_b, prev?.seq_b ?? 0),
    age_a_s: toNum(d.age_a_s, prev?.age_a_s ?? 0),
    age_b_s: toNum(d.age_b_s, prev?.age_b_s ?? 0),
    tx_fail_a: toNum(d.tx_fail_a, prev?.tx_fail_a ?? 0),
    tx_fail_b: toNum(d.tx_fail_b, prev?.tx_fail_b ?? 0),
    pdr_a: toNum(d.pdr_a, prev?.pdr_a ?? 100),
    pdr_b: toNum(d.pdr_b, prev?.pdr_b ?? 100),
    buf: toNum(d.buf, prev?.buf ?? 0),
    rssi: toNum(d.rssi, prev?.rssi ?? -60),
    uptime_s: toNum(d.uptime_s, prev?.uptime_s ?? 0),
    fw: typeof d.fw === 'string' ? d.fw : (prev?.fw ?? 'gw-0.1.0'),
    ts: toNum(d.ts, prev?.ts ?? 0),
    ntp_ok: d.ntp_ok === 0 || d.ntp_ok === 1 ? d.ntp_ok : undefined,
    ntp_age_s: toNullableNum(d.ntp_age_s) ?? undefined,
    wifi_drops: toNullableNum(d.wifi_drops) ?? undefined,
  };
}

function buildDoorIntervals(points: HistoryPoint[]): DoorInterval[] {
  const intervals: DoorInterval[] = [];
  let openStart: number | null = null;

  for (const pt of points) {
    if (pt.door === 1 && openStart === null) {
      openStart = pt.ts;
    } else if (pt.door === 0 && openStart !== null) {
      intervals.push({ startTs: openStart, endTs: pt.ts });
      openStart = null;
    }
  }
  if (openStart !== null && points.length > 0) {
    intervals.push({
      startTs: openStart,
      endTs: points[points.length - 1].ts,
    });
  }
  return intervals;
}

class MockFridgeClient implements FridgeClient {
  readonly isMockMode = true;
  private _state: ConnectionState = 'mock';
  private shadowListeners = new Set<ShadowListener>();
  private eventListeners = new Set<EventListener>();
  private connListeners = new Set<ConnectionListener>();
  private timerId: ReturnType<typeof setInterval> | null = null;
  private tickCount = 0;
  private sessionHistory: HistoryPoint[] = [];
  private bootTs = Date.now();
  private fanAutoOffAt = 0;
  private autoDoorCycle = false;
  private manualTempHold = false;
  private manualCompHold = false;
  private manualNodeBOffline = false;
  private latchedAlert = '';

  private current: FridgeShadow = {
    t_air: 4.9,
    t_food: 4.6,
    light: 0,
    door: 0,
    door_open_s: 0,
    vib: 0.013,
    comp: 1,
    fan: 0,
    room_t: 29.4,
    room_h: 61.2,
    pir: 0,
    pred_recovery_s: -1,
    anomaly: 0,
    alert: '',
    seq_a: 120,
    seq_b: 452,
    age_a_s: 1,
    age_b_s: 0,
    tx_fail_a: 0,
    tx_fail_b: 0,
    pdr_a: 99.6,
    pdr_b: 100.0,
    buf: 0,
    rssi: -55,
    uptime_s: 3600,
    fw: 'gw-0.1.0-sim',
    ts: Date.now() - 32,
  };

  constructor() {
    this.seedInitialHistory();
  }

  get connectionState(): ConnectionState {
    return this._state;
  }

  private seedInitialHistory(): void {
    const now = Date.now();
    const totalMinutes = 24 * 60;
    let tFood = 4.5;
    let tAir = 4.9;
    let comp: BinaryFlag = 1;

    for (let m = totalMinutes; m >= 2; m -= 2) {
      const ts = now - m * 60 * 1000;
      const cyclePos = m % 90;
      // Realistic door openings a few times across the day
      const doorOpen =
        (m <= 48 && m >= 44) ||
        (m <= 192 && m >= 188) ||
        (m <= 540 && m >= 534) ||
        (m <= 960 && m >= 956);

      if (doorOpen) {
        tAir = Math.min(9.4, tAir + 1.35);
        tFood = Math.min(6.7, tFood + 0.35);
      } else {
        if (tAir > 5.8) comp = 1;
        else if (tAir < 3.6) comp = 0;

        tAir += comp ? -0.22 : 0.16;
        tFood += (tAir - tFood) * 0.12;
      }

      if (cyclePos === 0 && !doorOpen) {
        tAir += 0.08;
      }

      this.sessionHistory.push({
        ts,
        t_food: Number(tFood.toFixed(2)),
        t_air: Number(tAir.toFixed(2)),
        door: doorOpen ? 1 : 0,
        comp,
      });
    }
  }

  private seedEvents: FridgeEvent[] | null = null;

  subscribe(onShadow: ShadowListener, onEvent: EventListener): () => void {
    this.shadowListeners.add(onShadow);
    this.eventListeners.add(onEvent);

    // Emit realistic recent events so the timeline is populated. They are built once per
    // client, so a re-subscribe (React StrictMode) re-emits the same events, which the
    // page then recognises as duplicates.
    const now = Date.now();
    this.seedEvents ??= [
      {
        id: `sim-seed-close-${now}`,
        ev: 'door_close',
        node: 'B',
        seq: this.current.seq_b - 6,
        duration_s: 14,
        ts: now - 4 * 60_000,
      },
      {
        id: `sim-seed-open-${now}`,
        ev: 'door_open',
        node: 'B',
        seq: this.current.seq_b - 9,
        ts: now - 4 * 60_000 - 14_000,
      },
      {
        id: `sim-seed-fan-${now}`,
        ev: 'fan_cmd',
        fan: 1,
        duration_s: 30,
        msg: 'เปิดพัดลมระบายอากาศ (30 วิ)',
        ts: now - 11 * 60_000,
      },
    ];
    for (const ev of [...this.seedEvents].reverse()) {
      onEvent(ev);
    }

    // Emit current snapshot on subscribe
    onShadow({ ...this.current }, now);
    this.ensureLoop();

    return () => {
      this.shadowListeners.delete(onShadow);
      this.eventListeners.delete(onEvent);
      if (this.shadowListeners.size === 0 && this.timerId !== null) {
        globalThis.clearInterval(this.timerId);
        this.timerId = null;
      }
    };
  }

  onConnectionState(listener: ConnectionListener): () => void {
    this.connListeners.add(listener);
    listener(this._state, 'โหมดจำลองข้อมูล (?mock=1)');
    return () => {
      this.connListeners.delete(listener);
    };
  }

  private ensureLoop(): void {
    if (this.timerId !== null) return;
    this.timerId = globalThis.setInterval(() => {
      this.stepSimulation();
    }, 2000);
  }

  private emitShadow(): void {
    const receivedAt = Date.now();
    const snapshot = { ...this.current };
    this.sessionHistory.push({
      ts: receivedAt,
      t_food: snapshot.t_food,
      t_air: snapshot.t_air,
      door: snapshot.door,
      comp: snapshot.comp,
    });
    if (this.sessionHistory.length > 2000) {
      this.sessionHistory.shift();
    }
    for (const cb of this.shadowListeners) {
      cb(snapshot, receivedAt);
    }
  }

  private emitEvent(ev: FridgeEvent): void {
    for (const cb of this.eventListeners) {
      cb(ev);
    }
  }

  private stepSimulation(): void {
    this.tickCount += 1;
    const now = Date.now();
    const prevDoor = this.current.door;

    let nextDoor: BinaryFlag = this.current.door;
    if (this.autoDoorCycle) {
      // Auto-open door every 20 seconds (10 ticks) for 6 seconds (3 ticks)
      const cycleTick = this.tickCount % 10;
      nextDoor = cycleTick >= 7 && cycleTick <= 9 ? 1 : 0;
    }

    if (this.fanAutoOffAt > 0 && now >= this.fanAutoOffAt) {
      this.fanAutoOffAt = 0;
      this.current.fan = 0;
    }

    let nextDoorOpenS = 0;
    if (nextDoor === 1) {
      nextDoorOpenS = prevDoor === 1 ? this.current.door_open_s + 2 : 2;
    }

    const nextSeqA = this.current.seq_a + 1;
    const nextSeqB = this.manualNodeBOffline
      ? this.current.seq_b
      : this.current.seq_b + 2;

    if (prevDoor === 0 && nextDoor === 1) {
      this.emitEvent({
        id: `sim-open-${now}`,
        ev: 'door_open',
        node: 'B',
        seq: nextSeqB,
        ts: now,
      });
    } else if (prevDoor === 1 && nextDoor === 0) {
      this.emitEvent({
        id: `sim-close-${now}`,
        ev: 'door_close',
        node: 'B',
        seq: nextSeqB,
        duration_s: this.current.door_open_s,
        ts: now,
      });
    }

    // Temperature & compressor physics (paused when user pins values manually)
    let tAir = this.current.t_air ?? 4.8;
    let tFood = this.current.t_food ?? 4.6;
    let comp = this.current.comp;

    if (!this.manualTempHold) {
      if (nextDoor === 1) {
        tAir = Math.min(11.5, tAir + 0.42);
        tFood = Math.min(8.4, tFood + 0.14);
      } else {
        if (!this.manualCompHold) {
          if (tAir > 5.7) comp = 1;
          else if (tAir < 3.9) comp = 0;
        }

        const coolingBoost = this.current.fan === 1 ? 0.12 : 0;
        tAir += comp === 1 ? -(0.14 + coolingBoost) : 0.08;
        tFood += (tAir - tFood) * 0.06;
      }
    }

    const simNetworkLatency = 22 + (this.tickCount % 5) * 6;
    const nextAgeB = this.manualNodeBOffline
      ? Math.max(35, this.current.age_b_s + 2)
      : this.tickCount % 3 === 0
        ? 1
        : 0;

    this.current = {
      ...this.current,
      t_air: Number(tAir.toFixed(2)),
      t_food: Number(tFood.toFixed(2)),
      light: nextDoor,
      door: nextDoor,
      door_open_s: nextDoorOpenS,
      comp,
      vib:
        comp === 1
          ? Number((0.011 + (this.tickCount % 3) * 0.002).toFixed(3))
          : 0.002,
      pir: nextDoor === 1 || this.tickCount % 12 === 0 ? 1 : 0,
      room_t: Number((29.4 + Math.sin(this.tickCount / 15) * 0.3).toFixed(1)),
      room_h: Number((61.0 + Math.cos(this.tickCount / 18) * 1.2).toFixed(1)),
      alert: this.latchedAlert,
      seq_a: nextSeqA,
      seq_b: nextSeqB,
      age_a_s: this.tickCount % 4 === 0 ? 2 : 1,
      age_b_s: nextAgeB,
      pdr_a: 99.6,
      pdr_b: this.manualNodeBOffline ? 82.5 : 100.0,
      rssi: -54 - (this.tickCount % 4),
      uptime_s: 3600 + Math.floor((now - this.bootTs) / 1000),
      ts: now - simNetworkLatency,
    };

    this.emitShadow();
  }

  async getHistory(range: HistoryRange): Promise<HistoryResult> {
    const hours = range === '1h' ? 1 : range === '6h' ? 6 : 24;
    const cutoff = Date.now() - hours * 3600 * 1000;
    const points = this.sessionHistory.filter((p) => p.ts >= cutoff);
    return {
      points,
      doorIntervals: buildDoorIntervals(points),
      source: 'mock',
    };
  }

  async sendCommand(cmd: FanCommand): Promise<void> {
    await new Promise((resolve) => window.setTimeout(resolve, 360));
    const now = Date.now();
    this.current = {
      ...this.current,
      fan: cmd.fan,
      ts: now - 25,
    };
    this.fanAutoOffAt =
      cmd.fan === 1 && cmd.duration_s > 0 ? now + cmd.duration_s * 1000 : 0;

    this.emitEvent({
      id: `sim-fan-${now}`,
      ev: 'fan_cmd',
      fan: cmd.fan,
      duration_s: cmd.duration_s,
      msg:
        cmd.fan === 1
          ? `สั่งเปิดพัดลม (${cmd.duration_s} วิ)`
          : 'สั่งปิดพัดลม',
      ts: now,
    });
    this.emitShadow();
  }

  getMockAutoCycle = (): boolean => this.autoDoorCycle;

  setMockAutoCycle = (enabled: boolean): void => {
    this.autoDoorCycle = enabled;
    if (enabled) {
      this.manualTempHold = false;
      this.manualCompHold = false;
    }
  };

  pushMockPacket = (): void => {
    this.stepSimulation();
  };

  setMockTelemetry = (patch: MockTelemetryPatch): void => {
    const now = Date.now();
    const prevDoor = this.current.door;
    const nextDoor = patch.door !== undefined ? patch.door : this.current.door;

    if (patch.t_food !== undefined || patch.t_air !== undefined) {
      this.manualTempHold = true;
    }
    if (patch.comp !== undefined) {
      this.manualCompHold = true;
    }
    if (patch.nodeOffline !== undefined) {
      this.manualNodeBOffline = patch.nodeOffline;
    }

    const nextSeqB = this.manualNodeBOffline
      ? this.current.seq_b
      : this.current.seq_b + 1;

    if (prevDoor === 0 && nextDoor === 1) {
      this.emitEvent({
        id: `sim-open-man-${now}`,
        ev: 'door_open',
        node: 'B',
        seq: nextSeqB,
        ts: now,
      });
    } else if (prevDoor === 1 && nextDoor === 0) {
      if (this.latchedAlert === 'DOOR_LEFT_OPEN') {
        this.latchedAlert = '';
      }
      this.emitEvent({
        id: `sim-close-man-${now}`,
        ev: 'door_close',
        node: 'B',
        seq: nextSeqB,
        duration_s: this.current.door_open_s,
        ts: now,
      });
    }

    const nextComp = patch.comp !== undefined ? patch.comp : this.current.comp;
    this.current = {
      ...this.current,
      t_food:
        patch.t_food !== undefined
          ? Number(patch.t_food.toFixed(2))
          : this.current.t_food,
      t_air:
        patch.t_air !== undefined
          ? Number(patch.t_air.toFixed(2))
          : this.current.t_air,
      comp: nextComp,
      vib: nextComp === 1 ? 0.013 : 0.002,
      door: nextDoor,
      light: nextDoor,
      pir: nextDoor,
      door_open_s:
        nextDoor === 0 ? 0 : Math.max(1, this.current.door_open_s),
      age_b_s: this.manualNodeBOffline ? Math.max(35, this.current.age_b_s) : 0,
      alert: this.latchedAlert,
      seq_b: nextSeqB,
      ts: now - 20,
    };
    this.emitShadow();
  };

  triggerMockDoorToggle = (): void => {
    this.setMockTelemetry({ door: this.current.door === 1 ? 0 : 1 });
  };

  triggerMockScenario = (scenario: MockAlertCode | 'RESET'): FridgeShadow => {
    const now = Date.now();
    if (scenario === 'RESET') {
      this.manualTempHold = false;
      this.manualCompHold = false;
      this.manualNodeBOffline = false;
      this.latchedAlert = '';
      this.current = {
        ...this.current,
        t_air: 4.9,
        t_food: 4.6,
        door: 0,
        light: 0,
        door_open_s: 0,
        pir: 0,
        comp: 1,
        vib: 0.013,
        age_a_s: 1,
        age_b_s: 0,
        pdr_b: 100.0,
        alert: '',
        seq_a: this.current.seq_a + 1,
        seq_b: this.current.seq_b + 1,
        ts: now - 20,
      };
      this.emitEvent({
        id: `sim-reset-${now}`,
        ev: 'system',
        msg: 'รีเซ็ตสัญญาณจำลองกลับสู่ปกติ (OK)',
        ts: now,
      });
      this.emitShadow();
      return { ...this.current };
    }

    this.latchedAlert = scenario;
    if (scenario === 'DOOR_LEFT_OPEN') {
      this.current = {
        ...this.current,
        door: 1,
        light: 1,
        pir: 1,
        door_open_s: Math.max(this.current.door_open_s, 62),
        alert: 'DOOR_LEFT_OPEN',
        seq_b: this.current.seq_b + 1,
        ts: now - 20,
      };
      this.emitEvent({
        id: `sim-alert-door-${now}`,
        ev: 'alert',
        code: 'DOOR_LEFT_OPEN',
        msg: `จำลอง: ประตูเปิดค้าง ${this.current.door_open_s} วินาที`,
        ts: now,
      });
    } else if (scenario === 'TEMP_HIGH') {
      this.manualTempHold = true;
      this.current = {
        ...this.current,
        t_food: 13.6,
        t_air: 10.2,
        alert: 'TEMP_HIGH',
        seq_a: this.current.seq_a + 1,
        ts: now - 20,
      };
      this.emitEvent({
        id: `sim-alert-temp-${now}`,
        ev: 'alert',
        code: 'TEMP_HIGH',
        msg: 'จำลอง: อุณหภูมิอาหาร 13.6°C (> 13.0°C)',
        ts: now,
      });
    } else if (scenario === 'COMPRESSOR_STOPPED') {
      this.manualCompHold = true;
      this.current = {
        ...this.current,
        door: 0,
        light: 0,
        door_open_s: 0,
        comp: 0,
        vib: 0.002,
        alert: 'COMPRESSOR_STOPPED',
        seq_b: this.current.seq_b + 1,
        ts: now - 20,
      };
      this.emitEvent({
        id: `sim-alert-comp-${now}`,
        ev: 'alert',
        code: 'COMPRESSOR_STOPPED',
        msg: 'จำลอง: คอมเพรสเซอร์หยุดทำงาน > 45 นาที',
        ts: now,
      });
    } else if (scenario === 'NODE_OFFLINE') {
      this.manualNodeBOffline = true;
      this.current = {
        ...this.current,
        age_b_s: 35,
        pdr_b: 82.5,
        alert: 'NODE_OFFLINE',
        ts: now - 20,
      };
      this.emitEvent({
        id: `sim-alert-offline-${now}`,
        ev: 'alert',
        code: 'NODE_OFFLINE',
        msg: 'จำลอง: Node B ขาดการติดต่อ > 30 วินาที',
        ts: now,
      });
    } else if (scenario === 'TEST_ALERT') {
      this.current = {
        ...this.current,
        alert: 'TEST_ALERT',
        ts: now - 20,
      };
      this.emitEvent({
        id: `sim-alert-test-${now}`,
        ev: 'alert',
        code: 'TEST_ALERT',
        msg: 'ยิงทดสอบ Webhook (TEST_ALERT)',
        ts: now,
      });
    }

    this.emitShadow();
    return { ...this.current };
  };

  triggerMockAlertTest = (): void => {
    if (this.current.alert) {
      this.triggerMockScenario('RESET');
    } else {
      this.triggerMockScenario('TEMP_HIGH');
    }
  };

  logMockEvent = (msg: string, code?: string): void => {
    const now = Date.now();
    this.emitEvent({
      id: `sim-custom-${now}`,
      ev: code ? 'alert' : 'system',
      code,
      msg,
      ts: now,
    });
  };
}

/** In-memory chart points (a day at one per ~3 s). The full recording lives in IndexedDB. */
const MAX_HISTORY_POINTS = 30_000;

class BlynkFridgeClient implements FridgeClient {
  readonly isMockMode = false;
  private state: ConnectionState = 'connecting';
  private shadows = new Set<ShadowListener>();
  private events = new Set<EventListener>();
  private connections = new Set<ConnectionListener>();
  private cancelTimer: (() => void) | null = null;
  private controller: AbortController | null = null;
  private stopped = true;
  private generation = 0;
  private current: FridgeShadow | null = null;
  private history: HistoryPoint[] = [];
  private lastPacket = '';
  private lastEvent = '';

  private historyReady: Promise<void>;

  constructor(private config: BlynkConfig) {
    // Restore the last day of the chart from this browser's recording (IndexedDB) so a
    // page refresh keeps earlier data. Points polled meanwhile stay after the restored ones.
    this.historyReady = isRecordingStoreAvailable()
      ? migrateLocalStorageLog()
          .catch(() => 0)
          .then(() => getRecentSamples(MAX_HISTORY_POINTS))
          .then((samples) => {
            const firstLive = this.history[0]?.ts ?? Infinity;
            const restored = localSamplesToHistory(samples).filter((p) => p.ts < firstLive);
            this.history = [...restored, ...this.history].slice(-MAX_HISTORY_POINTS);
          })
          .catch(() => undefined)
      : Promise.resolve();
  }
  get connectionState(): ConnectionState { return this.state; }

  private setState(state: ConnectionState, detail: string): void {
    this.state = state;
    for (const cb of this.connections) cb(state, detail);
  }

  private url(action: string): URL {
    const url = new URL(`https://${this.config.server}/external/api/${action}`);
    url.searchParams.set('token', this.config.token);
    return url;
  }

  subscribe(onShadow: ShadowListener, onEvent: EventListener): () => void {
    this.shadows.add(onShadow);
    this.events.add(onEvent);
    if (this.stopped) {
      this.stopped = false;
      const generation = ++this.generation;
      void this.poll(generation);
    }
    return () => {
      this.shadows.delete(onShadow);
      this.events.delete(onEvent);
      if (!this.shadows.size) {
        this.stopped = true;
        ++this.generation;
        this.cancelTimer?.();
        this.cancelTimer = null;
        this.controller?.abort();
      }
    };
  }

  onConnectionState(cb: ConnectionListener): () => void {
    this.connections.add(cb);
    cb(this.state);
    return () => { this.connections.delete(cb); };
  }

  private async poll(generation: number): Promise<void> {
    this.controller = new AbortController();
    const timeout = setTimeout(() => this.controller?.abort(), 8000);
    try {
      const url = this.url('get');
      url.searchParams.set('v0', ''); // JSON telemetry snapshot
      url.searchParams.set('v1', ''); // latest event
      const response = await fetch(url, { signal: this.controller.signal, cache: 'no-store', referrerPolicy: 'no-referrer' });
      if (!response.ok) throw new Error(`Blynk HTTP ${response.status}: ตรวจ Server, Token และ Datastream V0/V1`);
      const data = await response.json() as Record<string, unknown>;
      if (this.stopped || generation !== this.generation) return;
      const raw = data.v0;
      if (typeof raw === 'string' && raw && raw !== this.lastPacket) {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const next = normalizeShadow(parsed, this.current);
        // Never refresh freshness just because REST returns the same cached snapshot.
        this.current = next;
        this.lastPacket = raw;
        const now = Date.now();
        // Same rule as the local recording: no chart point for a packet that arrives stale
        // (e.g. hours old after a gateway reboot) or repeats the last gateway timestamp.
        const lastPoint = this.history[this.history.length - 1];
        const stale = next.ts > 0 && now - next.ts > RECORD_MAX_LATENCY_MS;
        const repeat = next.ts > 0 && lastPoint?.ts === next.ts;
        if (!stale && !repeat) {
          this.history.push({ ts: next.ts || now, t_food: next.t_food, t_air: next.t_air, door: next.door, comp: next.comp });
          if (this.history.length > MAX_HISTORY_POINTS) this.history.shift();
        }
        for (const cb of this.shadows) cb(next, now);
      }
      if (typeof data.v1 === 'string' && data.v1 && data.v1 !== this.lastEvent) {
        const event = JSON.parse(data.v1) as FridgeEvent;
        const ev = ['door_open', 'door_close', 'alert', 'fan_cmd'].includes(event.ev) ? event.ev : 'system';
        for (const cb of this.events) cb({ ...event, ev, id: `blynk-${event.ts}-${data.v1}`, ts: event.ts || Date.now() });
        this.lastEvent = data.v1;
      }
      if (!this.current) {
        this.setState('connecting', 'เชื่อมต่อ Blynk ได้ แต่ยังไม่มีข้อมูล shadow (V0) จาก Gateway');
      } else if (this.current.ts <= 0) {
        this.setState('stale', 'ได้รับข้อมูลแล้ว แต่ Gateway ยังไม่มีเวลาที่ซิงก์จาก NTP');
      } else if (Date.now() - this.current.ts > STALE_SHADOW_THRESHOLD_MS) {
        this.setState('stale', 'เชื่อมต่อ Blynk ได้ แต่ข้อมูล Gateway ไม่อัปเดตเกิน 15 วินาที — ตรวจไฟเลี้ยง Gateway และ Hotspot');
      } else {
        this.setState('live', 'เชื่อมต่อ Blynk HTTPS แล้ว และได้รับข้อมูลล่าสุดจาก Gateway');
      }
    } catch (error) {
      if (!this.stopped && generation === this.generation) this.setState('error', error instanceof Error ? error.message : 'เชื่อมต่อ Blynk ไม่สำเร็จ');
    } finally {
      clearTimeout(timeout);
      // Worker-backed timer: keeps the 3 s pace in a background tab during long recordings.
      if (!this.stopped && generation === this.generation) {
        this.cancelTimer = backgroundTimeout(() => void this.poll(generation), 3000);
      }
    }
  }

  async getHistory(range: HistoryRange): Promise<HistoryResult> {
    const hours = range === '1h' ? 1 : range === '6h' ? 6 : 24;
    await this.historyReady;
    const points = this.history.filter(p => p.ts >= Date.now() - hours * 3600000);
    return { points, doorIntervals: buildDoorIntervals(points), source: 'session', note: 'กราฟจากข้อมูลที่บันทึกไว้ในเครื่องนี้ (ประวัติบนคลาวด์ดูใน Blynk)' };
  }

  async sendCommand(cmd: FanCommand): Promise<void> {
    const url = this.url('update');
    url.searchParams.set('v2', JSON.stringify({ fan: cmd.fan, duration_s: cmd.duration_s }));
    const response = await fetch(url, { signal: AbortSignal.timeout(8000), cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error(`ส่งคำสั่ง Blynk ไม่สำเร็จ (HTTP ${response.status})`);
    // The UI confirms only when returning sensor telemetry reports actual fan state.
  }
}

class UnconfiguredCloudClient implements FridgeClient {
  readonly isMockMode = false;
  readonly connectionState: ConnectionState = 'disconnected';

  subscribe(): () => void {
    return () => {};
  }

  onConnectionState(listener: ConnectionListener): () => void {
    listener('disconnected', 'ยังไม่ได้ตั้งค่า Credential ของ Blynk');
    return () => {};
  }

  async getHistory(): Promise<HistoryResult> {
    return {
      points: [],
      doorIntervals: [],
      source: 'session',
      note: 'ยังไม่ได้ตั้งค่า Blynk — กรุณาใส่ Server / Auth Token หรือสลับกลับเป็นโหมดจำลอง',
    };
  }

  async sendCommand(): Promise<void> {
    throw new Error('ยังไม่ได้เชื่อมต่อ Blynk Cloud');
  }
}

export function createFridgeClient(
  mode: DataSourceMode,
  overrideConfig?: BlynkConfig | null,
): FridgeClient {
  if (mode === 'mock') {
    return new MockFridgeClient();
  }
  const config = overrideConfig ?? readBlynkConfig();
  return config ? new BlynkFridgeClient(config) : new UnconfiguredCloudClient();
}

let singletonClient: FridgeClient | null = null;

export function getFridgeClient(): FridgeClient {
  if (singletonClient) return singletonClient;
  singletonClient = createFridgeClient(resolveInitialDataMode());
  return singletonClient;
}
