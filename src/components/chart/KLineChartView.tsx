'use client';

import { AlertToastStack } from './AlertToastStack';
import { DrawingStyleBar } from './DrawingStyleBar';
import { usePriceStudies } from './usePriceStudies';

import { useEffect, useRef } from 'react';
import {
  dispose,
  init,
  registerIndicator,
  type Chart,
  type DeepPartial,
  type KLineData,
  type Period,
  type Styles,
} from 'klinecharts';
import { useChartController } from './ChartControllerProvider';
import { createChartController, INDICATOR_NAMES, type IndicatorName } from '@/lib/chart/controller';
import { registerCustomChartIndicator } from '@/lib/chart/customIndicatorCache';
import { evaluateDrawingAlerts, playAlertChime } from '@/lib/chart/alertEngine';
import {
  AI_GROUP_ID,
  BACKTEST_GROUP_ID,
  registerAiOverlays,
  USER_GROUP_ID,
} from '@/lib/chart/overlays';
import {
  loadUserDrawings,
  patchUserDrawingById,
  removeUserDrawingById,
  saveUserDrawings,
  upsertUserDrawing,
  type PersistedUserDrawing,
} from '@/lib/chart/userDrawings';
import { findClosestVisibleTimeframe } from '@/lib/chart/visibility';
import { getPrecisionForInstrument, isTimeframeSupported } from '@/lib/market/catalog';
import { fetchMarketKlines, fetchMarketTicker } from '@/lib/market/client';
import { EarlyTickBuffer } from '@/lib/market/earlyTickBuffer';
import { LiveCandleAggregator } from '@/lib/market/liveAggregator';
import { MarketSseClient } from '@/lib/market/sseClient';
import { refreshMountedCustomIndicator } from '@/lib/sandbox/runner';
import { useAlertStore, type AlertLogEntry } from '@/lib/store/alertStore';
import { useBacktestStore } from '@/lib/store/backtestStore';
import { useChartStore } from '@/lib/store/chartStore';
import { useCustomIndicatorStore } from '@/lib/store/customIndicatorStore';
import { useDataSourceStore } from '@/lib/store/dataSourceStore';
import { useMarketStore } from '@/lib/store/marketStore';
import { useMtfStore } from '@/lib/store/mtfStore';
import type { Candle, Timeframe } from '@/lib/types';

function toKLineData(c: Candle): KLineData {
  return { timestamp: c.timestamp, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume };
}

const PERIOD_MAP: Record<Timeframe, Period> = {
  '1m': { type: 'minute', span: 1 },
  '2m': { type: 'minute', span: 2 },
  '3m': { type: 'minute', span: 3 },
  '5m': { type: 'minute', span: 5 },
  '15m': { type: 'minute', span: 15 },
  '30m': { type: 'minute', span: 30 },
  '1h': { type: 'hour', span: 1 },
  '4h': { type: 'hour', span: 4 },
  '1d': { type: 'day', span: 1 },
};

// Decouple React sidebar updates (~120ms) and Worker custom indicators (900ms)
// from rAF-coalesced (~16ms) KLineChart canvas updates.
const STORE_SYNC_INTERVAL_MS = 120;
const CUSTOM_INDICATOR_THROTTLE_MS = 900;

function periodToTimeframe(p: Period): Timeframe {
  if (p.type === 'minute') {
    if (p.span === 1) return '1m';
    if (p.span === 2) return '2m';
    if (p.span === 3) return '3m';
    if (p.span === 5) return '5m';
    if (p.span === 30) return '30m';
    return '15m';
  }
  if (p.type === 'hour' && p.span === 1) return '1h';
  if (p.type === 'hour' && p.span === 4) return '4h';
  return '1d';
}

const DARK_CHART_STYLES: DeepPartial<Styles> = {
  grid: {
    show: true,
    horizontal: { show: true, size: 1, color: '#1b2332', style: 'solid' },
    vertical: { show: true, size: 1, color: '#1b2332', style: 'solid' },
  },
  candle: {
    type: 'candle_solid',
    bar: {
      upColor: '#26a69a',
      downColor: '#ef5350',
      noChangeColor: '#888888',
      upBorderColor: '#26a69a',
      downBorderColor: '#ef5350',
      noChangeBorderColor: '#888888',
      upWickColor: '#26a69a',
      downWickColor: '#ef5350',
      noChangeWickColor: '#888888',
    },
    priceMark: {
      show: true,
      high: { show: true, color: '#94a3b8', textSize: 10 },
      low: { show: true, color: '#94a3b8', textSize: 10 },
      last: {
        show: true,
        upColor: '#26a69a',
        downColor: '#ef5350',
        noChangeColor: '#64748b',
        line: { show: true, style: 'dashed', dashedValue: [4, 4], size: 1 },
      },
    },
    tooltip: {
      showRule: 'always',
      showType: 'standard',
      title: { show: true, color: '#cbd5e1', size: 12 },
      legend: { color: '#94a3b8', size: 11 },
    },
  },
  indicator: {
    tooltip: {
      showRule: 'always',
      title: { color: '#cbd5e1', size: 11 },
      legend: { color: '#94a3b8', size: 11 },
    },
  },
  xAxis: {
    axisLine: { color: '#243044' },
    tickLine: { color: '#243044' },
    tickText: { color: '#94a3b8', size: 11 },
  },
  yAxis: {
    axisLine: { color: '#243044' },
    tickLine: { color: '#243044' },
    tickText: { color: '#94a3b8', size: 11 },
  },
  separator: { size: 1, color: '#243044', fill: true },
  crosshair: {
    horizontal: { line: { color: '#475569' }, text: { backgroundColor: '#334155', color: '#f8fafc' } },
    vertical: { line: { color: '#475569' }, text: { backgroundColor: '#334155', color: '#f8fafc' } },
  },
};

export function KLineChartView({
  onEvaluatePlan,
  jumpRequest,
}: {
  onEvaluatePlan?: (prompt: string) => void;
  jumpRequest?: { nonce: number; entry: AlertLogEntry | null };
}) {
  const attachStudies = usePriceStudies();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<Chart | null>(null);
  const sseClientRef = useRef<MarketSseClient | null>(null);
  const aggregatorRef = useRef<LiveCandleAggregator | null>(null);
  const storeFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const customIndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const customIndLastRunRef = useRef(0);
  const customIndSeqRef = useRef(0);
  const loadWaitersRef = useRef<Array<() => void>>([]);
  const mountedRef = useRef(true);
  const loadedKeyRef = useRef<string>('');
  const restoredSymbolRef = useRef<string>('');
  const prevLivePriceRef = useRef<number | null>(null);
  const pendingJumpIdRef = useRef<string | null>(null);
  const activeAlertDrawingsRef = useRef<PersistedUserDrawing[]>([]);
  const alertCandlesRef = useRef<Candle[]>([]);
  const earlyTickBufferRef = useRef<EarlyTickBuffer>(new EarlyTickBuffer(200));
  const streamSessionKeyRef = useRef<string>('');
  const historyReadyRef = useRef<boolean>(false);
  const canvasCallbackRef = useRef<((bar: KLineData) => void) | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const pendingCanvasBarRef = useRef<Candle | null>(null);
  const lastTickArrivalAtRef = useRef<number>(0);
  const frameIntervalMsRef = useRef<number | null>(null);
  const streamRttMsRef = useRef<number | null>(null);
  const streamReusedRef = useRef<boolean>(false);
  const controllerRef = useRef<ReturnType<typeof createChartController> | null>(null);
  const loadSeqRef = useRef(0);
  const activeAbortRef = useRef<AbortController | null>(null);

  const market = useMarketStore((s) => s.market);
  const symbol = useMarketStore((s) => s.symbol);
  const timeframe = useMarketStore((s) => s.timeframe);
  const errorMessage = useMarketStore((s) => s.errorMessage);
  const configVersion = useDataSourceStore((s) => s.configVersion);
  const { registerController } = useChartController();

  // Initialize KLineChart strictly on the client with clean dispose()
  useEffect(() => {
    mountedRef.current = true;
    const el = containerRef.current;
    if (!el) return;

    registerAiOverlays();
    useCustomIndicatorStore.getState().hydrate();
    const chart = init(el, { styles: DARK_CHART_STYLES });
    if (!chart) return;
    chartRef.current = chart;

    const syncUi = () => {
      if (!chartRef.current) return;
      const present = new Set(chartRef.current.getIndicators().map((i) => i.name));
      const activeIndicators = INDICATOR_NAMES.filter((n): n is IndicatorName => present.has(n));
      const aiOverlayCount = chartRef.current.getOverlays({ groupId: AI_GROUP_ID }).length;
      const userOverlayCount = controllerRef.current
        ? controllerRef.current.listUserDrawings().length
        : chartRef.current.getOverlays({ groupId: USER_GROUP_ID }).length;
      const backtestOverlayCount = chartRef.current.getOverlays({
        groupId: BACKTEST_GROUP_ID,
      }).length;
      useChartStore
        .getState()
        .syncFromChart(activeIndicators, aiOverlayCount, userOverlayCount, backtestOverlayCount);
    };

    const runEnabledCustomIndicators = async () => {
      const ctl = controllerRef.current;
      if (!mountedRef.current || !ctl) return;
      const enabledDefs = useCustomIndicatorStore.getState().indicators.filter((i) => i.enabled);
      if (enabledDefs.length === 0) return;
      const candles = ctl.getCandles();
      if (candles.length === 0) return;
      const seq = ++customIndSeqRef.current;
      for (const def of enabledDefs) {
        if (!mountedRef.current || seq !== customIndSeqRef.current) return;
        await refreshMountedCustomIndicator(ctl, def, candles);
      }
    };

    const scheduleCustomIndicatorRefresh = (immediate = false) => {
      const hasEnabled = useCustomIndicatorStore.getState().indicators.some((i) => i.enabled);
      if (!hasEnabled) return;
      if (immediate) {
        if (customIndTimerRef.current) {
          clearTimeout(customIndTimerRef.current);
          customIndTimerRef.current = null;
        }
        customIndLastRunRef.current = Date.now();
        void runEnabledCustomIndicators();
        return;
      }
      const now = Date.now();
      const elapsed = now - customIndLastRunRef.current;
      if (elapsed >= CUSTOM_INDICATOR_THROTTLE_MS) {
        if (customIndTimerRef.current) {
          clearTimeout(customIndTimerRef.current);
          customIndTimerRef.current = null;
        }
        customIndLastRunRef.current = now;
        void runEnabledCustomIndicators();
      } else if (!customIndTimerRef.current) {
        customIndTimerRef.current = setTimeout(() => {
          customIndTimerRef.current = null;
          customIndLastRunRef.current = Date.now();
          void runEnabledCustomIndicators();
        }, CUSTOM_INDICATOR_THROTTLE_MS - elapsed);
      }
    };

    const resolveWaiters = () => {
      const waiters = loadWaitersRef.current.splice(0);
      waiters.forEach((fn) => fn());
    };

    let previousClose: number | undefined;
    const changeFromClose = (price: number) =>
      previousClose && previousClose > 0 ? ((price - previousClose) / previousClose) * 100 : undefined;

    let referenceTimer: ReturnType<typeof setTimeout> | undefined;
    const clearReference = () => {
      clearTimeout(referenceTimer);
      if (useMarketStore.getState().spotMid !== null) useMarketStore.setState({ spotMid: null });
    };

    const refreshAlertCache = (allDrawings: readonly PersistedUserDrawing[]) => {
      const enabled = allDrawings.filter((d) => d.config?.alert?.enabled);
      activeAlertDrawingsRef.current = enabled;
      useAlertStore.getState().setActiveAlertCount(enabled.length);
    };

    const scheduleCanvasBar = (bar: Candle) => {
      pendingCanvasBarRef.current = bar;
      if (rafIdRef.current !== null) return;
      rafIdRef.current = window.requestAnimationFrame(() => {
        rafIdRef.current = null;
        const latest = pendingCanvasBarRef.current;
        pendingCanvasBarRef.current = null;
        if (latest && canvasCallbackRef.current) {
          canvasCallbackRef.current(toKLineData(latest));
        }
      });
    };

    const stopRealtime = () => {
      clearReference();
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      pendingCanvasBarRef.current = null;
      canvasCallbackRef.current = null;
      streamSessionKeyRef.current = '';
      historyReadyRef.current = false;
      earlyTickBufferRef.current.reset();
      lastTickArrivalAtRef.current = 0;
      frameIntervalMsRef.current = null;
      streamRttMsRef.current = null;
      streamReusedRef.current = false;
      if (storeFlushTimerRef.current) {
        clearTimeout(storeFlushTimerRef.current);
        storeFlushTimerRef.current = null;
      }
      if (customIndTimerRef.current) {
        clearTimeout(customIndTimerRef.current);
        customIndTimerRef.current = null;
      }
      if (sseClientRef.current) {
        sseClientRef.current.close();
        sseClientRef.current = null;
      }
      aggregatorRef.current = null;
    };

    const startStreamSession = (
      mkt: ReturnType<typeof useMarketStore.getState>['market'],
      sym: string,
      tf: Timeframe,
      src: ReturnType<ReturnType<typeof useDataSourceStore.getState>['getSourceForMarket']>,
      seed: Candle | null,
      forceRestart = false,
    ) => {
      const sessionKey = `${mkt}:${sym}:${tf}:${useDataSourceStore.getState().configVersion}`;
      if (!forceRestart && sseClientRef.current && streamSessionKeyRef.current === sessionKey) {
        return;
      }
      stopRealtime();
      streamSessionKeyRef.current = sessionKey;
      historyReadyRef.current = seed !== null;

      const aggregator = new LiveCandleAggregator({
        market: mkt,
        timeframe: tf,
        seedCandle: seed,
      });
      aggregatorRef.current = aggregator;

      const syncInterval = mkt === 'crypto' ? STORE_SYNC_INTERVAL_MS : 0;
      const isActive = (): boolean => {
        const state = useMarketStore.getState();
        return (
          mountedRef.current &&
          sseClientRef.current === client &&
          state.symbol === sym &&
          state.market === mkt &&
          state.timeframe === tf
        );
      };
      let lastStoreSyncAt = 0;
      let lastSyncedBarTs = seed?.timestamp ?? 0;
      let pendingCandle: Candle | null = null;
      let pendingPct: number | undefined;

      const flushStoreSync = () => {
        if (storeFlushTimerRef.current) {
          clearTimeout(storeFlushTimerRef.current);
          storeFlushTimerRef.current = null;
        }
        if (!isActive() || !pendingCandle) return;
        lastStoreSyncAt = Date.now();
        lastSyncedBarTs = pendingCandle.timestamp;
        useMarketStore.setState({
          lastPrice: pendingCandle.close,
          liveCandle: pendingCandle,
          ...(pendingPct !== undefined ? { priceChange24hPct: pendingPct } : {}),
          ...(streamRttMsRef.current !== null ? { streamRttMs: streamRttMsRef.current } : {}),
          streamReused: streamReusedRef.current,
          ...(frameIntervalMsRef.current !== null ? { frameIntervalMs: frameIntervalMsRef.current } : {}),
        });
        pendingCandle = null;
        pendingPct = undefined;
      };

      const client = new MarketSseClient({
        params: {
          market: mkt,
          provider: src.provider,
          symbol: sym,
          timeframe: tf,
          ...(mkt === 'mt5' && seed ? { lastBarTime: seed.timestamp } : {}),
          apiKey: src.apiKey,
          apiSecret: src.apiSecret,
          realtimeApiKey: src.realtimeApiKey,
          feed: src.feed,
          customBaseUrl: src.customBaseUrl,
          customStreamUrl: src.customStreamUrl,
        },
        onConnectionState: (state) => {
          if (!isActive()) return;
          if (state === 'connecting') useMarketStore.getState().setConnStatus('connecting');
          else if (state === 'reconnecting') useMarketStore.getState().setConnStatus('reconnecting');
          else if (state === 'offline') useMarketStore.getState().setConnStatus('offline');
        },
        onEvent: (event) => {
          if (!isActive()) return;
          if (event.type === 'tick' && (event.market !== mkt || event.symbol !== sym)) return;
          if (event.type === 'spot_reference') {
            if (mkt !== 'commodity' || event.symbol !== sym) return;
            clearTimeout(referenceTimer);
            useMarketStore.setState({ spotMid: event.price });
            referenceTimer = setTimeout(clearReference, 3000);
            return;
          }
          if (event.type === 'status') {
            if (typeof event.rttMs === 'number' && Number.isFinite(event.rttMs)) {
              streamRttMsRef.current = event.rttMs;
            }
            if (typeof event.reused === 'boolean') {
              streamReusedRef.current = event.reused;
            }
            const mapped =
              event.state === 'connected'
                ? 'live'
                : event.state === 'market_closed'
                  ? 'market_closed'
                  : event.state === 'fallback_poll'
                    ? 'polling'
                    : 'reconnecting';
            const state = useMarketStore.getState();
            if (state.connStatus === 'market_closed' && mapped === 'live' && previousClose !== undefined) {
              chart.resetData();
              return;
            }
            useMarketStore.setState({
              connStatus: mapped,
              streamProvider: event.provider,
              streamMessage: event.message ?? null,
              ...(streamRttMsRef.current !== null ? { streamRttMs: streamRttMsRef.current } : {}),
              streamReused: streamReusedRef.current,
            });
            return;
          }
          if (event.type === 'tick') {
            const arrivalNow = performance.now();
            if (lastTickArrivalAtRef.current > 0) {
              const delta = arrivalNow - lastTickArrivalAtRef.current;
              if (delta > 0 && delta < 30_000) {
                frameIntervalMsRef.current =
                  frameIntervalMsRef.current === null
                    ? delta
                    : frameIntervalMsRef.current * 0.7 + delta * 0.3;
              }
            }
            lastTickArrivalAtRef.current = arrivalNow;
            if (typeof event.rttMs === 'number' && Number.isFinite(event.rttMs)) {
              streamRttMsRef.current = event.rttMs;
            }

            // During parallel boot, buffer early ticks until historical klines arrive
            if (!historyReadyRef.current) {
              earlyTickBufferRef.current.push(event);
              return;
            }

            if (!aggregator.getCurrentCandle()) {
              const latest = alertCandlesRef.current.at(-1);
              if (latest) aggregator.reset(latest);
            }
            const updated = aggregator.applyTick(event);
            if (!updated) return;

            // Incremental trailing-bar update for alert cache (ZERO 500-bar .map()!)
            const cachedBars = alertCandlesRef.current;
            if (cachedBars.length > 0) {
              const tail = cachedBars[cachedBars.length - 1]!;
              if (tail.timestamp === updated.timestamp) {
                cachedBars[cachedBars.length - 1] = updated;
              } else if (updated.timestamp > tail.timestamp) {
                cachedBars.push(updated);
                if (cachedBars.length > 600) cachedBars.shift();
              }
            } else {
              cachedBars.push(updated);
            }

            // rAF-coalesced (~16ms) zero-flicker canvas bar update!
            scheduleCanvasBar(updated);

            // Hot-path alert evaluation using IN-MEMORY cached drawings (ZERO localStorage / JSON.parse!)
            const prevLive = prevLivePriceRef.current;
            prevLivePriceRef.current = updated.close;
            const alertDrawings = activeAlertDrawingsRef.current;
            if (alertDrawings.length > 0 && prevLive !== null && prevLive !== updated.close) {
              const hits = evaluateDrawingAlerts({
                drawings: alertDrawings,
                prevPrice: prevLive,
                currPrice: updated.close,
                currentBarTs: updated.timestamp,
                currentBarIndex: Math.max(0, cachedBars.length - 1),
                candles: cachedBars,
              });
              if (hits.length > 0) {
                let playedSound = false;
                for (const hit of hits) {
                  patchUserDrawingById(mkt, sym, hit.drawingId, {
                    alertPatch: hit.alertPatch,
                  });
                  useAlertStore.getState().pushTriggered(hit, mkt, sym);
                  if (hit.soundEnabled && !playedSound) {
                    playedSound = true;
                    playAlertChime();
                  }
                }
                refreshAlertCache(loadUserDrawings(mkt, sym));
              }
            }

            // Decoupled Worker recomputation (~900ms throttle) for enabled custom indicators ONLY.
            scheduleCustomIndicatorRefresh(false);

            pendingCandle = updated;
            pendingPct = event.priceChangePercent ?? changeFromClose(updated.close) ?? pendingPct;
            const now = Date.now();
            const elapsed = now - lastStoreSyncAt;
            const rolled = updated.timestamp !== lastSyncedBarTs;
            if (rolled || elapsed >= syncInterval) {
              flushStoreSync();
            } else if (!storeFlushTimerRef.current) {
              storeFlushTimerRef.current = setTimeout(
                flushStoreSync,
                syncInterval - elapsed,
              );
            }
          }
        },
      });
      sseClientRef.current = client;
      client.connect();
    };

    chart.setDataLoader({
      getBars: async ({ type, timestamp, period, callback }) => {
        const { market: mkt, symbol: sym } = useMarketStore.getState();
        const tf = periodToTimeframe(period);
        if (!isTimeframeSupported(mkt, tf)) {
          callback([], false);
          return;
        }
        const src = useDataSourceStore.getState().getSourceForMarket(mkt);

        let reqSeq = loadSeqRef.current;
        let signal: AbortSignal | undefined;
        if (type === 'init' || type === 'update') {
          activeAbortRef.current?.abort();
          const ac = new AbortController();
          activeAbortRef.current = ac;
          signal = ac.signal;
          reqSeq = ++loadSeqRef.current;
        }

        const isStale = () => {
          const state = useMarketStore.getState();
          return !mountedRef.current || reqSeq !== loadSeqRef.current || state.market !== mkt ||
            state.symbol !== sym || state.timeframe !== tf;
        };

        try {
          if (type === 'init' || type === 'update') {
            useMarketStore.setState({ errorMessage: null, connStatus: 'connecting', streamMessage: null });
            const request = {
              market: mkt,
              provider: src.provider,
              symbol: sym,
              apiKey: src.apiKey,
              apiSecret: src.apiSecret,
              feed: src.feed,
              customBaseUrl: src.customBaseUrl,
              signal,
            };
            // Metadata can lag by several retries. Never block subscribeBar on it.
            previousClose = undefined;
            const initialPct = useMarketStore.getState().priceChange24hPct;
            void fetchMarketTicker(request).then((ticker) => {
              if (isStale() || signal?.aborted || !ticker) return;
              const state = useMarketStore.getState();
              previousClose = ticker.previousClose;
              if (ticker.priceChangePercent !== null && state.priceChange24hPct === initialPct) {
                state.setPriceChange24hPct(changeFromClose(state.lastPrice ?? ticker.lastPrice) ?? ticker.priceChangePercent);
              }
              if (ticker.displayName) state.setDisplayName(ticker.displayName);
            });
            // Launch SSE stream IN PARALLEL with historical klines (non-MT5) so we never wait serially!
            if (mkt !== 'mt5') {
              startStreamSession(mkt, sym, tf, src, null, true);
            }
            // Cover a full VWAP session plus the previous boundary, even on 24h symbols.
            const limit = mkt === 'mt5' && tf === '1m' ? 1500 : mkt === 'mt5' && tf === '2m' ? 750 : 500;
            const candles = await fetchMarketKlines({ ...request, timeframe: tf, limit });
            if (isStale()) return;

            const mergedCandles = [...candles];
            let last = mergedCandles.at(-1);
            if (aggregatorRef.current && last) {
              aggregatorRef.current.reset(last);
              const flushed = earlyTickBufferRef.current.flushInto(aggregatorRef.current);
              if (flushed) {
                if (flushed.timestamp === last.timestamp) {
                  mergedCandles[mergedCandles.length - 1] = flushed;
                } else if (flushed.timestamp > last.timestamp) {
                  mergedCandles.push(flushed);
                }
                last = flushed;
              }
            }
            alertCandlesRef.current = mergedCandles;
            historyReadyRef.current = true;

            if (last) {
              const pct = changeFromClose(last.close);
              useMarketStore.setState({
                lastPrice: last.close, liveCandle: last,
                ...(pct !== undefined ? { priceChange24hPct: pct } : {}),
              });
            }
            callback(mergedCandles.map(toKLineData), {
              backward: false,
              forward: mkt === 'crypto' ? candles.length >= 500 : false,
            });

            // Restore persisted user drawings filtered by active timeframe visibility
            const symKey = `${mkt}:${sym}:${tf}`;
            if (restoredSymbolRef.current !== symKey && controllerRef.current) {
              restoredSymbolRef.current = symKey;
              const saved = loadUserDrawings(mkt, sym);
              controllerRef.current.restoreUserDrawings(saved, tf);
              refreshAlertCache(saved);
              if (pendingJumpIdRef.current) {
                const jid = pendingJumpIdRef.current;
                pendingJumpIdRef.current = null;
                setTimeout(() => controllerRef.current?.selectOverlayById(jid), 60);
              }
            }
            // Reset live-alert baseline on history load so stale levels never false-fire
            prevLivePriceRef.current = null;
            // Recompute & mount any enabled custom indicators inside Web Worker
            scheduleCustomIndicatorRefresh(true);
            resolveWaiters();
          } else if (type === 'forward' && timestamp !== null && mkt === 'crypto') {
            const older = await fetchMarketKlines({
              market: mkt,
              provider: src.provider,
              symbol: sym,
              timeframe: tf,
              limit: 300,
              endTime: timestamp - 1,
              apiKey: src.apiKey,
              customBaseUrl: src.customBaseUrl,
            });
            if (isStale()) return;
            callback(older.map(toKLineData), { backward: false, forward: older.length >= 300 });
          } else {
            callback([], false);
          }
        } catch (e) {
          if (isStale() || signal?.aborted) return;
          useMarketStore.getState().setErrorMessage((e as Error).message || '行情拉取失败');
          if (mkt !== 'crypto') useMarketStore.getState().setConnStatus('delayed');
          callback([], false);
          resolveWaiters();
        }
      },
      subscribeBar: ({ period, callback }) => {
        const { market: mkt, symbol: sym } = useMarketStore.getState();
        const tf = periodToTimeframe(period);
        if (!isTimeframeSupported(mkt, tf)) return;
        const src = useDataSourceStore.getState().getSourceForMarket(mkt);
        canvasCallbackRef.current = callback;

        const lastBar = chart.getDataList().at(-1);
        const seed: Candle | null = lastBar
          ? {
              timestamp: lastBar.timestamp,
              open: lastBar.open,
              high: lastBar.high,
              low: lastBar.low,
              close: lastBar.close,
              volume: lastBar.volume ?? 0,
            }
          : null;

        // Reuse the parallel SSE session started in getBars (or start one now for MT5 / reconnect)
        startStreamSession(mkt, sym, tf, src, seed, mkt === 'mt5');
      },
      unsubscribeBar: () => {
        stopRealtime();
      },
    });

    // Default volume sub-pane
    chart.createIndicator({ name: 'VOL' }, false);
    attachStudies(chart);

    const controller = createChartController(chart, {
      setTimeframe: (nextTf) => {
        if (useMarketStore.getState().timeframe === nextTf) return Promise.resolve();
        return new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 4000);
          loadWaitersRef.current.push(() => {
            clearTimeout(timer);
            resolve();
          });
          useMarketStore.getState().setTimeframe(nextTf);
        });
      },
      getContextMeta: () => {
        const st = useMarketStore.getState();
        return { market: st.market, symbol: st.symbol, timeframe: st.timeframe };
      },
      onUserDrawingUpsert: (drawing) => {
        const st = useMarketStore.getState();
        const nextAll = upsertUserDrawing(st.market, st.symbol, drawing);
        refreshAlertCache(nextAll);
      },
      onUserDrawingRemove: (id) => {
        const st = useMarketStore.getState();
        const nextAll = removeUserDrawingById(st.market, st.symbol, id);
        refreshAlertCache(nextAll);
      },
      onUserDrawingsClearAll: () => {
        const st = useMarketStore.getState();
        saveUserDrawings(st.market, st.symbol, []);
        refreshAlertCache([]);
      },
      onSelectionChange: (_id, snapshot) => {
        useChartStore.getState().setSelectedOverlay(snapshot);
      },
      onDrawingFinished: () => {
        useChartStore.getState().setActiveDrawingTool('pointer');
      },
      registerCustomIndicator: (def) => registerCustomChartIndicator(def, registerIndicator),
      onChange: syncUi,
    });
    controllerRef.current = controller;

    // Hydrate persisted 3-state OHLC magnet mode onto the chart controller
    const savedMagnet = useChartStore.getState().hydrateMagnetMode();
    controller.setMagnetMode(savedMagnet);

    registerController(controller);
    useChartStore.getState().setReady(true);
    syncUi();

    const initState = useMarketStore.getState();
    const prec = getPrecisionForInstrument(initState.market, initState.symbol);
    loadedKeyRef.current = `${initState.market}:${initState.symbol}:${initState.timeframe}:${useDataSourceStore.getState().configVersion}`;
    chart.setSymbol({
      ticker: `${initState.market}:${initState.symbol}`,
      pricePrecision: prec.price,
      volumePrecision: prec.volume,
    });
    chart.setPeriod(PERIOD_MAP[initState.timeframe]);

    const ro = new ResizeObserver(() => {
      chartRef.current?.resize();
    });
    ro.observe(el);

    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        controller.cancelPendingDrawing();
        useChartStore.getState().setActiveDrawingTool('pointer');
      } else if (e.key === 'Enter') {
        if (controller.finishPendingDrawing()) {
          e.preventDefault();
        }
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (useChartStore.getState().selectedUserOverlayId) {
          e.preventDefault();
          controller.deleteSelectedUserOverlay();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      mountedRef.current = false;
      window.removeEventListener('keydown', handleKeyDown);
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      ro.disconnect();
      stopRealtime();
      resolveWaiters();
      controllerRef.current = null;
      registerController(null);
      useChartStore.getState().setReady(false);
      dispose(el);
      chartRef.current = null;
    };
  }, [registerController]);

  // React to market / symbol / timeframe / dataSource changes:
  // ALWAYS clear stale AI overlays cleanly on any market, symbol, or timeframe switch!
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const nextKey = `${market}:${symbol}:${timeframe}:${configVersion}`;
    if (loadedKeyRef.current === nextKey) return;

    const prevParts = loadedKeyRef.current.split(':');
    const prevTicker = `${prevParts[0]}:${prevParts[1]}`;
    const nextTicker = `${market}:${symbol}`;
    const prevTf = prevParts[2];
    const prevVer = prevParts[3];
    loadedKeyRef.current = nextKey;

    // Clear AI drawings and backtest overlays/results on any market / symbol / timeframe switch;
    // Clear previous symbol's user overlays ONLY when switching market/symbol (keep hidden drawings in store on timeframe switch!).
    prevLivePriceRef.current = null;
    if (prevTicker !== nextTicker) {
      activeAlertDrawingsRef.current = [];
      alertCandlesRef.current = [];
      controllerRef.current?.cancelPendingDrawing();
      useChartStore.getState().setActiveDrawingTool('pointer');
      useChartStore.getState().setSelectedOverlay(null);
      restoredSymbolRef.current = '';
      chart.removeOverlay({ groupId: AI_GROUP_ID });
      chart.removeOverlay({ groupId: USER_GROUP_ID });
      chart.removeOverlay({ groupId: BACKTEST_GROUP_ID });
      useBacktestStore.getState().clearResult();
      const present = new Set(chart.getIndicators().map((i) => i.name));
      useChartStore.getState().syncFromChart(
        INDICATOR_NAMES.filter((n): n is IndicatorName => present.has(n)),
        0,
        0,
        0,
      );
    } else if (prevTf !== timeframe) {
      restoredSymbolRef.current = '';
      chart.removeOverlay({ groupId: AI_GROUP_ID });
      chart.removeOverlay({ groupId: BACKTEST_GROUP_ID });
      useBacktestStore.getState().clearResult();
      const present = new Set(chart.getIndicators().map((i) => i.name));
      useChartStore.getState().syncFromChart(
        INDICATOR_NAMES.filter((n): n is IndicatorName => present.has(n)),
        0,
        undefined,
        0,
      );
    }

    const prec = getPrecisionForInstrument(market, symbol);
    if (prevTicker !== nextTicker) {
      chart.setSymbol({ ticker: nextTicker, pricePrecision: prec.price, volumePrecision: prec.volume });
      if (prevTf !== timeframe) {
        chart.setPeriod(PERIOD_MAP[timeframe]);
      }
    } else if (prevTf !== timeframe) {
      chart.setPeriod(PERIOD_MAP[timeframe]);
    } else if (prevVer !== String(configVersion)) {
      chart.resetData();
    }
  }, [market, symbol, timeframe, configVersion]);

  // Debounced 800ms silent MTF resonance refresh after market/symbol/provider settles
  useEffect(() => {
    const timer = setTimeout(() => {
      void useMtfStore.getState().refresh({
        activeCandles: controllerRef.current?.getCandles(),
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [market, symbol, configVersion]);

  const jumpToAlertDrawing = (entry: AlertLogEntry) => {
    const st = useMarketStore.getState();
    const targetList = loadUserDrawings(entry.market, entry.symbol);
    const drawing = targetList.find((d) => d.id === entry.drawingId);
    if (!drawing) return;
    const targetTf = findClosestVisibleTimeframe(drawing.config?.visibility, st.timeframe);
    if (st.market !== entry.market || st.symbol !== entry.symbol) {
      pendingJumpIdRef.current = drawing.id;
      st.setMarket(entry.market, entry.symbol);
      if (targetTf && targetTf !== st.timeframe) st.setTimeframe(targetTf);
      return;
    }
    if (targetTf && targetTf !== st.timeframe) {
      pendingJumpIdRef.current = drawing.id;
      st.setTimeframe(targetTf);
      return;
    }
    controllerRef.current?.selectOverlayById(drawing.id);
  };

  useEffect(() => {
    if (jumpRequest && jumpRequest.nonce > 0 && jumpRequest.entry) {
      jumpToAlertDrawing(jumpRequest.entry);
    }
  }, [jumpRequest]);

  return (
    <div className="relative h-full w-full bg-[#0d1117]">
      <div ref={containerRef} className="h-full w-full" data-testid="kline-chart-container" />
      <DrawingStyleBar
        onEvaluatePlan={onEvaluatePlan}
        offsetTopClass={errorMessage ? 'top-14' : 'top-2'}
      />
      <AlertToastStack
        onJump={jumpToAlertDrawing}
        onDiagnose={(prompt) => onEvaluatePlan?.(prompt)}
      />
      {errorMessage && (
        <div
          data-testid="chart-error-banner"
          className="pointer-events-auto absolute top-3 left-1/2 z-20 flex max-w-[90%] -translate-x-1/2 items-center gap-2.5 rounded-md border border-rose-500/40 bg-rose-950/95 px-3.5 py-2 text-xs text-rose-200 shadow-lg"
        >
          <span className="break-words">{errorMessage}</span>
          <button
            type="button"
            data-testid="chart-retry-btn"
            onClick={() => {
              useMarketStore.getState().setErrorMessage(null);
              chartRef.current?.resetData();
            }}
            className="shrink-0 rounded bg-rose-500/30 px-2 py-0.5 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/50"
          >
            重试
          </button>
        </div>
      )}
    </div>
  );
}
