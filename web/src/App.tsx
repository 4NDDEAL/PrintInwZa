import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AiAndAmbientStrip } from './components/AiAndAmbientStrip';
import { EventTimeline } from './components/EventTimeline';
import { MockSimulatorPanel } from './components/MockSimulatorPanel';
import { SensorDayPage } from './components/SensorDayPage';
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
  MAX_LOCAL_EVENTS,
  MAX_LOCAL_SAMPLES,
  clearLocalLog,
  eventKey,
  loadLocalEvents,
  loadLocalSamples,
  shouldRecordSample,
  saveLocalEvents,
  saveLocalSamples,
} from './data/localLog';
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

const THEME_STORAGE_KEY = 'sfg-theme-pref';
const MAX_RECORDED_SAMPLES = MAX_LOCAL_SAMPLES;
const MAX_TIMELINE_EVENTS = 20;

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

  // Live (cloud) data is restored from this browser's local log; mock data is never stored.
  const [events, setEvents] = useState<FridgeEvent[]>(() =>
    dataMode === 'cloud' ? loadLocalEvents().slice(0, MAX_TIMELINE_EVENTS) : [],
  );
  const [recordedSamples, setRecordedSamples] = useState<RecordedSample[]>(() =>
    dataMode === 'cloud' ? loadLocalSamples() : [],
  );
  const localEventsRef = useRef<FridgeEvent[]>(
    dataMode === 'cloud' ? loadLocalEvents() : [],
  );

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
        setRecordedSamples((prev) => {
          if (!shouldRecordSample(prev[prev.length - 1], nextShadow, latencyMs)) return prev;
          const next = [...prev, { receivedAtMs, latencyMs, shadow: nextShadow }];
          return next.length > MAX_RECORDED_SAMPLES
            ? next.slice(next.length - MAX_RECORDED_SAMPLES)
            : next;
        });
      },
      (event) => {
        // A fresh client re-reads Blynk's latest event (V1) after every reload or mode switch:
        // ignore an event this page already has instead of logging another copy.
        const key = eventKey(event);
        const known = (list: FridgeEvent[]) => list.some((e) => eventKey(e) === key);
        if (!client.isMockMode && known(localEventsRef.current)) return;
        setEvents((prev) => (known(prev) ? prev : [event, ...prev].slice(0, MAX_TIMELINE_EVENTS)));
        if (!client.isMockMode) {
          localEventsRef.current = [event, ...localEventsRef.current].slice(0, MAX_LOCAL_EVENTS);
          saveLocalEvents(localEventsRef.current);
        }
      },
    );

    return () => {
      unsubConn();
      unsubData();
    };
  }, [client]);

  // Back up live samples to localStorage so a refresh or closed tab keeps the recording.
  useEffect(() => {
    if (client.isMockMode) return;
    saveLocalSamples(recordedSamples);
  }, [client, recordedSamples]);

  const handleClearLocalLog = useCallback(() => {
    if (!window.confirm('ลบข้อมูลที่บันทึกไว้ในเครื่องนี้ทั้งหมด? (ควร Export CSV ก่อน)')) return;
    clearLocalLog();
    localEventsRef.current = [];
    setRecordedSamples([]);
    setEvents([]);
  }, []);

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

  const handleExportCsv = useCallback(() => {
    if (recordedSamples.length === 0) return;
    downloadCsv(buildCsvContent(recordedSamples), 'smart-fridge-guard');
  }, [recordedSamples, downloadCsv]);

  // Live mode exports the full local event log; mock mode exports what the timeline shows.
  const exportableEvents = client.isMockMode ? events : localEventsRef.current;
  const handleExportEventsCsv = useCallback(() => {
    const list = client.isMockMode ? events : localEventsRef.current;
    if (list.length === 0) return;
    downloadCsv(buildEventsCsvContent(list), 'smart-fridge-guard-events');
  }, [client, events, downloadCsv]);

  const handleDataModeChange = useCallback(
    (nextMode: DataSourceMode) => {
      if (nextMode === dataMode) return;
      persistDataMode(nextMode);
      setDataMode(nextMode);
      setAutoCycle(false);
      setLastDiscordResult(null);
      setShadow(null);
      setLastReceivedMs(null);
      const restoredEvents = nextMode === 'cloud' ? loadLocalEvents() : [];
      localEventsRef.current = restoredEvents;
      setEvents(restoredEvents.slice(0, MAX_TIMELINE_EVENTS));
      setRecordedSamples(nextMode === 'cloud' ? loadLocalSamples() : []);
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
          <SensorDayPage />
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
              recordedCount={recordedSamples.length}
              onExportCsv={handleExportCsv}
              eventCount={exportableEvents.length}
              onExportEventsCsv={handleExportEventsCsv}
              localLogEnabled={!client.isMockMode}
              onClearLocalLog={handleClearLocalLog}
            />
          </div>
        </div>
      </main>
      )}
    </div>
  );
}

export default App;
