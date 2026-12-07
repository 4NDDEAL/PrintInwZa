import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AiAndAmbientStrip } from './components/AiAndAmbientStrip';
import { EventTimeline } from './components/EventTimeline';
import { MockSimulatorPanel } from './components/MockSimulatorPanel';
import { StateTiles } from './components/StateTiles';
import { StatusHero } from './components/StatusHero';
import { SystemHealth } from './components/SystemHealth';
import { TemperatureChart } from './components/TemperatureChart';
import { TopHeader, type ThemePreference } from './components/TopHeader';
import {
  formatCustomDiscordMessage,
  formatDiscordAlertMessage,
  isValidDiscordWebhookUrl,
  readDiscordEnabled,
  readDiscordWebhookUrl,
  saveDiscordEnabled,
  saveDiscordWebhookUrl,
  sendDiscordWebhook,
  type DiscordSendResult,
  type MockAlertCode,
} from './data/discordWebhook';
import {
  clearSavedBlynkConfig,
  createFridgeClient,
  persistDataMode,
  readBlynkConfig,
  readSavedBlynkConfig,
  resolveInitialDataMode,
  saveBlynkConfig,
  type DataSourceMode,
  type MockTelemetryPatch,
  type BlynkConfig,
} from './data/fridgeClient';
import {
  RECENT_SAMPLES_IN_MEMORY,
  clearLocalLog,
  dedupeEvents,
  eventKey,
  shouldRecordSample,
} from './data/localLog';
import {
  appendSample,
  clearRecording,
  getAllEvents,
  getAllSamples,
  getRecentSamples,
  getRecordingSummary,
  isRecordingStoreAvailable,
  migrateLocalStorageLog,
  putEvent,
  requestPersistentStorage,
  type RecordingSummary,
} from './data/recordingStore';
import {
  buildCsvContent,
  buildEventsCsvContent,
  computeLatencyStats,
  computeSampleLatencyMs,
  deriveStatus,
} from './domain/deriveStatus';
import type {
  ConnectionState,
  FanCommand,
  FridgeEvent,
  FridgeShadow,
  HistoryRange,
  HistoryResult,
  RecordedSample,
} from './types/fridge';

const SensorDayPage = lazy(() => import('./components/SensorDayPage').then((module) => ({ default: module.SensorDayPage })));

const THEME_STORAGE_KEY = 'sfg-theme-pref';
const MAX_TIMELINE_EVENTS = 20;

function storageErrorText(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'QuotaExceededError') {
    return 'พื้นที่เก็บข้อมูลในเบราว์เซอร์เต็ม — Export CSV แล้วค่อยล้าง log (ข้อมูลใหม่ยังไม่ถูกบันทึก)';
  }
  return `บันทึกข้อมูลลงเครื่องไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}`;
}

type AppView = 'live' | 'day';
const DAY_VIEW_HASH = '#/day';
const viewFromHash = (): AppView =>
  typeof window !== 'undefined' && window.location.hash === DAY_VIEW_HASH ? 'day' : 'live';

const VIEW_TABS: { id: AppView; label: string; hash: string }[] = [
  { id: 'live', label: 'แดชบอร์ดสด', hash: '#/' },
  { id: 'day', label: 'ข้อมูลทั้งวัน (แยกเซนเซอร์)', hash: DAY_VIEW_HASH },
];

export function App() {
  const [view, setView] = useState<AppView>(viewFromHash);

  useEffect(() => {
    // Only "#/..." hashes are page routes; in-page anchors (#main-content, #sensor-*) keep the view.
    const onHashChange = () => {
      if (window.location.hash === '' || window.location.hash.startsWith('#/')) setView(viewFromHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const [dataMode, setDataMode] = useState<DataSourceMode>(() =>
    resolveInitialDataMode(),
  );
  const [cloudConfigVersion, setCloudConfigVersion] = useState<number>(0);

  const [autoCycle, setAutoCycle] = useState<boolean>(false);
  const [discordUrl, setDiscordUrl] = useState<string>(() =>
    readDiscordWebhookUrl(),
  );
  const [discordEnabled, setDiscordEnabled] = useState<boolean>(() =>
    readDiscordEnabled(),
  );
  const [discordSending, setDiscordSending] = useState<boolean>(false);
  const [lastDiscordResult, setLastDiscordResult] =
    useState<DiscordSendResult | null>(null);

  const client = useMemo(
    () => createFridgeClient(dataMode),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dataMode, cloudConfigVersion],
  );

  const activeBlynkConfig = useMemo(
    () => readBlynkConfig(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cloudConfigVersion, dataMode],
  );
  const savedBlynkConfig = useMemo(
    () => readSavedBlynkConfig(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cloudConfigVersion],
  );

  const [theme, setTheme] = useState<ThemePreference>(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'light' || saved === 'dark' || saved === 'system') {
        return saved;
      }
    } catch {
      // Ignore storage access errors
    }
    return 'system';
  });
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light';
    return window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  });

  const [connectionState, setConnectionState] = useState<ConnectionState>(
    client.connectionState,
  );
  const [connectionDetail, setConnectionDetail] = useState<string | undefined>();
  const [shadow, setShadow] = useState<FridgeShadow | null>(null);
  const [lastReceivedMs, setLastReceivedMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [flashKey, setFlashKey] = useState<number>(0);

  // Live (cloud) data is recorded in this browser's IndexedDB and restored from it on load;
  // mock data is never stored. `recordedSamples` is only the recent in-memory window.
  const [events, setEvents] = useState<FridgeEvent[]>([]);
  const [recordedSamples, setRecordedSamples] = useState<RecordedSample[]>([]);
  const [recording, setRecording] = useState<RecordingSummary | null>(null);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [storagePersistent, setStoragePersistent] = useState<boolean | null>(null);
  const knownEventKeysRef = useRef<Set<string>>(new Set());
  const lastRecordedRef = useRef<RecordedSample | undefined>(undefined);

  const [range, setRange] = useState<HistoryRange>('1h');
  const [history, setHistory] = useState<HistoryResult>({
    points: [],
    doorIntervals: [],
    source: client.isMockMode ? 'mock' : 'session',
  });

  // Track duration since last door/compressor transition for state tiles
  const [doorClosedSinceMs, setDoorClosedSinceMs] = useState<number | null>(null);
  const [compStateSinceMs, setCompStateSinceMs] = useState<number | null>(null);
  const prevDoorRef = useRef<0 | 1 | null>(null);
  const prevCompRef = useRef<0 | 1 | null>(null);

  // Apply theme preference to <html>
  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors
    }

    const root = document.documentElement;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');

    const syncTheme = () => {
      const isDark = theme === 'dark' || (theme === 'system' && mq.matches);
      root.classList.toggle('dark', isDark);
      setResolvedTheme(isDark ? 'dark' : 'light');
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) {
        metaTheme.setAttribute('content', isDark ? '#0B1117' : '#F3F6F8');
      }
    };

    syncTheme();
    mq.addEventListener('change', syncTheme);
    return () => mq.removeEventListener('change', syncTheme);
  }, [theme]);

  // 1-second clock tick for stale-shadow detection (> 15 s => NO DATA)
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Subscribe to live/mock telemetry and events
  useEffect(() => {
    knownEventKeysRef.current = new Set();
    lastRecordedRef.current = undefined;
    const unsubConn = client.onConnectionState((next, detail) => {
      setConnectionState(next);
      setConnectionDetail(detail);
    });

    const unsubData = client.subscribe(
      (nextShadow, receivedAtMs) => {
        setShadow(nextShadow);
        setLastReceivedMs(receivedAtMs);
        setNowMs(receivedAtMs);
        setFlashKey((k) => k + 1);

        if (prevDoorRef.current === null) {
          if (nextShadow.door === 0) setDoorClosedSinceMs(receivedAtMs);
        } else if (prevDoorRef.current === 1 && nextShadow.door === 0) {
          setDoorClosedSinceMs(receivedAtMs);
        }
        prevDoorRef.current = nextShadow.door;

        if (prevCompRef.current === null || prevCompRef.current !== nextShadow.comp) {
          setCompStateSinceMs(receivedAtMs);
        }
        prevCompRef.current = nextShadow.comp;

        const latencyMs = computeSampleLatencyMs(nextShadow.ts, receivedAtMs);
        if (!shouldRecordSample(lastRecordedRef.current, nextShadow, latencyMs)) return;
        const sample: RecordedSample = { receivedAtMs, latencyMs, shadow: nextShadow };
        lastRecordedRef.current = sample;
        setRecordedSamples((prev) => {
          const next = [...prev, sample];
          return next.length > RECENT_SAMPLES_IN_MEMORY
            ? next.slice(next.length - RECENT_SAMPLES_IN_MEMORY)
            : next;
        });
        if (!client.isMockMode) {
          appendSample(sample)
            .then(() => {
              setRecordingError(null);
              setRecording((prev) => ({
                samples: (prev?.samples ?? 0) + 1,
                events: prev?.events ?? 0,
                firstMs: prev?.firstMs ?? receivedAtMs,
                lastMs: receivedAtMs,
              }));
            })
            .catch((err: unknown) => setRecordingError(storageErrorText(err)));
        }
      },
      (event) => {
        // A fresh client re-reads Blynk's latest event (V1) after every reload or mode switch:
        // ignore an event this page already has instead of logging another copy.
        const key = eventKey(event);
        if (knownEventKeysRef.current.has(key)) return;
        knownEventKeysRef.current.add(key);
        setEvents((prev) =>
          prev.some((e) => eventKey(e) === key) ? prev : [event, ...prev].slice(0, MAX_TIMELINE_EVENTS),
        );
        if (!client.isMockMode) {
          putEvent(event)
            .then((added) => {
              if (added) setRecording((prev) => (prev ? { ...prev, events: prev.events + 1 } : prev));
            })
            .catch((err: unknown) => setRecordingError(storageErrorText(err)));
        }
      },
    );

    return () => {
      unsubConn();
      unsubData();
    };
  }, [client]);

  // Restore the live recording from IndexedDB (moving an old localStorage log over first).
  useEffect(() => {
    setRecording(null);
    setRecordingError(null);
    if (client.isMockMode) return;
    if (!isRecordingStoreAvailable()) {
      setRecordingError('เบราว์เซอร์นี้บันทึกข้อมูลลงเครื่องไม่ได้ (ไม่มี IndexedDB) — ข้อมูลจะหายเมื่อปิดหน้า');
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        setStoragePersistent(await requestPersistentStorage());
        await migrateLocalStorageLog();
        const [recent, storedEvents, summary] = await Promise.all([
          getRecentSamples(RECENT_SAMPLES_IN_MEMORY),
          getAllEvents(),
          getRecordingSummary(),
        ]);
        if (cancelled) return;
        storedEvents.forEach((e) => knownEventKeysRef.current.add(eventKey(e)));
        setEvents((prev) => {
          const merged = [...prev, ...storedEvents].sort((a, b) => b.ts - a.ts);
          return dedupeEvents(merged).slice(0, MAX_TIMELINE_EVENTS);
        });
        setRecordedSamples((prev) => {
          const seen = new Set(recent.map((s) => s.receivedAtMs));
          const merged = [...recent, ...prev.filter((s) => !seen.has(s.receivedAtMs))];
          return merged.slice(-RECENT_SAMPLES_IN_MEMORY);
        });
        const lastStored = recent[recent.length - 1];
        if (lastStored && (!lastRecordedRef.current || lastStored.receivedAtMs > lastRecordedRef.current.receivedAtMs)) {
          lastRecordedRef.current = lastStored;
        }
        setRecording(summary);
      } catch (err) {
        if (!cancelled) setRecordingError(storageErrorText(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client]);

  const handleClearLocalLog = useCallback(() => {
    const count = recording?.samples ?? 0;
    if (
      !window.confirm(
        `ลบข้อมูลที่บันทึกไว้ในเครื่องนี้ทั้งหมด ${count.toLocaleString('en-US')} แถว? ลบแล้วกู้คืนไม่ได้ (ควร Export CSV ก่อน)`,
      )
    ) {
      return;
    }
    void clearRecording()
      .then(() => {
        clearLocalLog();
        knownEventKeysRef.current = new Set();
        lastRecordedRef.current = undefined;
        setRecording({ samples: 0, events: 0, firstMs: null, lastMs: null });
        setRecordedSamples([]);
        setEvents([]);
      })
      .catch((err: unknown) => setRecordingError(storageErrorText(err)));
  }, [recording?.samples]);

  // Refresh chart history when range changes or every 15s (plus on new packets in live session)
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const result = await client.getHistory(range);
      if (!cancelled) setHistory(result);
    };
    void load();
    const id = window.setInterval(() => void load(), 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [client, range, shadow?.ts]);

  const status = useMemo(
    () => deriveStatus(shadow, nowMs, shadow && shadow.ts > 0 && lastReceivedMs !== null ? Math.min(lastReceivedMs, shadow.ts) : lastReceivedMs),
    [shadow, nowMs, lastReceivedMs],
  );

  const latencyStats = useMemo(
    () => computeLatencyStats(recordedSamples),
    [recordedSamples],
  );

  const handleSendFanCommand = useCallback(
    async (cmd: FanCommand) => {
      await client.sendCommand(cmd);
    },
    [client],
  );

  const downloadCsv = useCallback((csv: string, prefix: string) => {
    // BOM so Excel opens Thai text correctly.
    const blob = new Blob([String.fromCharCode(0xfeff) + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${prefix}-${new Date()
      .toISOString()
      .slice(0, 19)
      .replace(/[:T]/g, '-')}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, []);

  // Live mode exports the whole recording from IndexedDB; mock mode exports what is in memory.
  const handleExportCsv = useCallback(() => {
    if (client.isMockMode) {
      if (recordedSamples.length > 0) downloadCsv(buildCsvContent(recordedSamples), 'smart-fridge-guard');
      return;
    }
    void getAllSamples()
      .then((all) => {
        if (all.length > 0) downloadCsv(buildCsvContent(all), 'smart-fridge-guard');
      })
      .catch((err: unknown) => setRecordingError(storageErrorText(err)));
  }, [client, recordedSamples, downloadCsv]);

  const handleExportEventsCsv = useCallback(() => {
    if (client.isMockMode) {
      if (events.length > 0) downloadCsv(buildEventsCsvContent(events), 'smart-fridge-guard-events');
      return;
    }
    void getAllEvents()
      .then((all) => {
        if (all.length > 0) downloadCsv(buildEventsCsvContent(all), 'smart-fridge-guard-events');
      })
      .catch((err: unknown) => setRecordingError(storageErrorText(err)));
  }, [client, events, downloadCsv]);

  const sampleCount = client.isMockMode ? recordedSamples.length : (recording?.samples ?? 0);
  const eventCount = client.isMockMode ? events.length : (recording?.events ?? 0);

  const handleDataModeChange = useCallback(
    (nextMode: DataSourceMode) => {
      if (nextMode === dataMode) return;
      persistDataMode(nextMode);
      setDataMode(nextMode);
      setAutoCycle(false);
      setLastDiscordResult(null);
      setShadow(null);
      setLastReceivedMs(null);
      // The client effect restores the live recording from IndexedDB for the new client.
      setEvents([]);
      setRecordedSamples([]);
      setDoorClosedSinceMs(null);
      setCompStateSinceMs(null);
      prevDoorRef.current = null;
      prevCompRef.current = null;
      setHistory({
        points: [],
        doorIntervals: [],
        source: nextMode === 'mock' ? 'mock' : 'session',
      });
    },
    [dataMode],
  );

  const handleSaveCloudConfig = useCallback((cfg: BlynkConfig) => {
    saveBlynkConfig(cfg);
    setShadow(null);
    setLastReceivedMs(null);
    // Keep the local log: changing the token must not wipe recorded data.
    setCloudConfigVersion((v) => v + 1);
  }, []);

  const handleClearCloudConfig = useCallback(() => {
    clearSavedBlynkConfig();
    setShadow(null);
    setLastReceivedMs(null);
    setCloudConfigVersion((v) => v + 1);
  }, []);

  const handleToggleAutoCycle = useCallback(
    (next: boolean) => {
      setAutoCycle(next);
      client.setMockAutoCycle?.(next);
    },
    [client],
  );

  const handleToggleDiscordEnabled = useCallback((next: boolean) => {
    setDiscordEnabled(next);
    saveDiscordEnabled(next);
  }, []);

  const handleSaveDiscordUrl = useCallback((url: string) => {
    saveDiscordWebhookUrl(url);
    const active = readDiscordWebhookUrl();
    setDiscordUrl(active);
    if (isValidDiscordWebhookUrl(active)) {
      setDiscordEnabled(true);
      saveDiscordEnabled(true);
    }
  }, []);

  const dispatchDiscordMessage = useCallback(
    (message: string) => {
      if (!isValidDiscordWebhookUrl(discordUrl)) {
        setLastDiscordResult({
          ok: false,
          error: 'ยังไม่ได้ตั้งค่า Discord Webhook URL ที่ถูกต้อง',
          sentAtMs: Date.now(),
          message: '',
        });
        return;
      }

      setDiscordSending(true);
      void sendDiscordWebhook(message, discordUrl).then((res) => {
        setDiscordSending(false);
        setLastDiscordResult(res);
      });
    },
    [discordUrl],
  );

  const handleTriggerScenario = useCallback(
    (scenario: MockAlertCode | 'RESET') => {
      const nextShadow = client.triggerMockScenario?.(scenario);
      if (!nextShadow || scenario === 'RESET') {
        setLastDiscordResult(null);
        return;
      }

      if (scenario !== 'TEST_ALERT' && !discordEnabled) {
        return;
      }
      if (scenario !== 'TEST_ALERT' && !isValidDiscordWebhookUrl(discordUrl)) {
        return;
      }

      dispatchDiscordMessage(formatDiscordAlertMessage(scenario, nextShadow));
    },
    [client, discordEnabled, discordUrl, dispatchDiscordMessage],
  );

  const handleSendCustomDiscord = useCallback(
    (rawMessage: string, includeTelemetry: boolean) => {
      const formatted = formatCustomDiscordMessage(
        rawMessage,
        shadow,
        includeTelemetry,
      );
      if (!formatted) return;

      client.logMockEvent?.(`ส่งข้อความ Discord เอง: ${rawMessage.trim()}`, 'CUSTOM_NOTIFY');
      dispatchDiscordMessage(formatted);
    },
    [client, dispatchDiscordMessage, shadow],
  );

  const handleUpdateTelemetry = useCallback(
    (patch: MockTelemetryPatch) => {
      client.setMockTelemetry?.(patch);
    },
    [client],
  );

  const handlePushPacket = useCallback(() => {
    client.pushMockPacket?.();
  }, [client]);

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      <TopHeader
        dataMode={dataMode}
        onDataModeChange={handleDataModeChange}
        hasCloudCredentials={Boolean(activeBlynkConfig)}
        savedCloudConfig={savedBlynkConfig}
        onSaveCloudConfig={handleSaveCloudConfig}
        onClearCloudConfig={handleClearCloudConfig}
        connectionState={connectionState}
        connectionDetail={connectionDetail}
        lastReceivedMs={lastReceivedMs}
        resolvedTheme={resolvedTheme}
        onThemeChange={setTheme}
      />

      <nav
        aria-label="เลือกหน้า"
        className="mx-auto flex max-w-[1360px] gap-1 border-b border-[var(--border-hairline)] px-4 sm:px-6"
      >
        {VIEW_TABS.map((tab) => (
          <a
            key={tab.id}
            href={tab.hash}
            aria-current={view === tab.id ? 'page' : undefined}
            className={`-mb-px inline-flex min-h-[44px] items-center border-b-2 px-3 text-sm font-medium ${
              view === tab.id
                ? 'border-[var(--accent)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            {tab.label}
          </a>
        ))}
      </nav>

      {view === 'day' && (
        <main id="main-content" className="mx-auto max-w-[1360px] px-4 py-4 sm:px-6 sm:py-6">
          <Suspense fallback={<p role="status">กำลังโหลด…</p>}>
            <SensorDayPage />
          </Suspense>
        </main>
      )}

      {view === 'live' && dataMode === 'mock' && (
        <MockSimulatorPanel
          shadow={shadow}
          autoCycle={autoCycle}
          onToggleAutoCycle={handleToggleAutoCycle}
          onTriggerScenario={handleTriggerScenario}
          onUpdateTelemetry={handleUpdateTelemetry}
          onPushPacket={handlePushPacket}
          discordUrl={discordUrl}
          discordEnabled={discordEnabled}
          onToggleDiscordEnabled={handleToggleDiscordEnabled}
          onSaveDiscordUrl={handleSaveDiscordUrl}
          discordSending={discordSending}
          lastDiscordResult={lastDiscordResult}
          onSendCustomDiscord={handleSendCustomDiscord}
        />
      )}

      {view === 'live' && (
      <main
        id="main-content"
        className="mx-auto max-w-[1360px] px-4 py-4 sm:px-6 sm:py-6"
      >
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-5">
          {/* Top-Left (lg) / 1st (mobile): 3-second Overall Status */}
          <div className="lg:col-span-6 lg:col-start-1 lg:row-start-1">
            <StatusHero status={status} shadow={shadow} flashKey={flashKey} />
          </div>

          {/* Top-Left below Hero (lg) / 2nd (mobile): Door, Compressor, Fan Control */}
          <div className="lg:col-span-6 lg:col-start-1 lg:row-start-2">
            <StateTiles
              shadow={shadow}
              doorClosedSinceMs={doorClosedSinceMs}
              compStateSinceMs={compStateSinceMs}
              onSendFanCommand={handleSendFanCommand}
            />
          </div>

          {/* Middle full-width band (lg) / 3rd (mobile): AI Recovery + Room + PIR */}
          <div className="lg:col-span-12 lg:col-start-1 lg:row-start-3">
            <AiAndAmbientStrip shadow={shadow} />
          </div>

          {/* Top-Right (lg) / 4th (mobile): Temperature Chart aligned flush with Hero + Tiles */}
          <div className="lg:col-span-6 lg:col-start-7 lg:row-start-1 lg:row-span-2">
            <TemperatureChart
              points={history.points}
              doorIntervals={history.doorIntervals}
              range={range}
              onRangeChange={setRange}
              sourceNote={history.note}
            />
          </div>

          {/* Bottom-Left (lg) / 5th (mobile): Event Timeline */}
          <div className="lg:col-span-5 lg:col-start-1 lg:row-start-4">
            <EventTimeline events={events} />
          </div>

          {/* Bottom-Right (lg) / 6th (mobile): System Health & CSV Export */}
          <div className="lg:col-span-7 lg:col-start-6 lg:row-start-4">
            <SystemHealth
              shadow={shadow}
              latencyStats={latencyStats}
              recordedCount={sampleCount}
              onExportCsv={handleExportCsv}
              eventCount={eventCount}
              onExportEventsCsv={handleExportEventsCsv}
              localLogEnabled={!client.isMockMode}
              onClearLocalLog={handleClearLocalLog}
              recording={recording}
              recordingError={recordingError}
              storagePersistent={storagePersistent}
            />
          </div>
        </div>
      </main>
      )}
    </div>
  );
}

export default App;
