'use client';

import { useEffect, useRef } from 'react';
import { dispose, init, type Chart, type DeepPartial, type KLineData, type Period, type Styles } from 'klinecharts';
import { useChartController } from './ChartControllerProvider';
import { createChartController, INDICATOR_NAMES, type IndicatorName } from '@/lib/chart/controller';
import { AI_GROUP_ID, registerAiOverlays } from '@/lib/chart/overlays';
import { DEFAULT_WS_BASE, KlineStream } from '@/lib/market/binanceWs';
import { getPrecisionForInstrument, isTimeframeSupported } from '@/lib/market/catalog';
import { fetchMarketKlines, fetchMarketTicker } from '@/lib/market/client';
import { UsStockWsStream } from '@/lib/market/usStockWs';
import { useChartStore } from '@/lib/store/chartStore';
import { useDataSourceStore } from '@/lib/store/dataSourceStore';
import { useMarketStore } from '@/lib/store/marketStore';
import type { Candle, Timeframe } from '@/lib/types';

function toKLineData(c: Candle): KLineData {
  return { timestamp: c.timestamp, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume };
}

const PERIOD_MAP: Record<Timeframe, Period> = {
  '15m': { type: 'minute', span: 15 },
  '1h': { type: 'hour', span: 1 },
  '4h': { type: 'hour', span: 4 },
  '1d': { type: 'day', span: 1 },
};

function periodToTimeframe(p: Period): Timeframe {
  if (p.type === 'minute' && p.span === 15) return '15m';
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

export function KLineChartView() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<Chart | null>(null);
  const streamRef = useRef<KlineStream | null>(null);
  const usStreamRef = useRef<UsStockWsStream | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const loadWaitersRef = useRef<Array<() => void>>([]);
  const mountedRef = useRef(true);
  const loadedKeyRef = useRef<string>('');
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
    const chart = init(el, { styles: DARK_CHART_STYLES });
    if (!chart) return;
    chartRef.current = chart;

    const syncUi = () => {
      if (!chartRef.current) return;
      const present = new Set(chartRef.current.getIndicators().map((i) => i.name));
      const activeIndicators = INDICATOR_NAMES.filter((n): n is IndicatorName => present.has(n));
      const aiOverlayCount = chartRef.current.getOverlays({ groupId: AI_GROUP_ID }).length;
      useChartStore.getState().syncFromChart(activeIndicators, aiOverlayCount);
    };

    const resolveWaiters = () => {
      const waiters = loadWaitersRef.current.splice(0);
      waiters.forEach((fn) => fn());
    };

    const wsBase = process.env.NEXT_PUBLIC_BINANCE_WS_BASE || DEFAULT_WS_BASE;

    const stopRealtime = () => {
      if (streamRef.current) {
        streamRef.current.close();
        streamRef.current = null;
      }
      if (usStreamRef.current) {
        usStreamRef.current.close();
        usStreamRef.current = null;
      }
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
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

        const isStale = () => !mountedRef.current || ((type === 'init' || type === 'update') && reqSeq !== loadSeqRef.current);

        try {
          if (type === 'init' || type === 'update') {
            useMarketStore.getState().setErrorMessage(null);
            const [candles, ticker] = await Promise.all([
              fetchMarketKlines({
                market: mkt,
                provider: src.provider,
                symbol: sym,
                timeframe: tf,
                limit: 500,
                apiKey: src.apiKey,
                apiSecret: src.apiSecret,
                customBaseUrl: src.customBaseUrl,
                signal,
              }),
              fetchMarketTicker({
                market: mkt,
                provider: src.provider,
                symbol: sym,
                apiKey: src.apiKey,
                apiSecret: src.apiSecret,
                customBaseUrl: src.customBaseUrl,
                signal,
              }),
            ]);
            if (isStale()) return;
            const last = candles.at(-1);
            if (last) useMarketStore.getState().setLastPrice(last.close);
            if (ticker) {
              if (ticker.priceChangePercent !== null) {
                useMarketStore.getState().setPriceChange24hPct(ticker.priceChangePercent);
              }
              if (ticker.displayName) {
                useMarketStore.getState().setDisplayName(ticker.displayName);
              }
              if (mkt !== 'crypto') {
                useMarketStore
                  .getState()
                  .setConnStatus(ticker.marketState === 'open' ? 'polling' : 'delayed');
              }
            } else if (mkt !== 'crypto') {
              useMarketStore.getState().setConnStatus('delayed');
            }
            callback(candles.map(toKLineData), {
              backward: false,
              forward: mkt === 'crypto' ? candles.length >= 500 : false,
            });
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
            if (!mountedRef.current) return;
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
        stopRealtime();
        const { market: mkt, symbol: sym } = useMarketStore.getState();
        const tf = periodToTimeframe(period);
        if (!isTimeframeSupported(mkt, tf)) return;
        const src = useDataSourceStore.getState().getSourceForMarket(mkt);

        if (mkt === 'crypto' && src.provider === 'binance') {
          const stream = new KlineStream({
            symbol: sym,
            timeframe: tf,
            wsBase,
            fetchLatest: (limit) =>
              fetchMarketKlines({ market: 'crypto', provider: 'binance', symbol: sym, timeframe: tf, limit }),
            onStatus: (status) => {
              if (mountedRef.current) useMarketStore.getState().setConnStatus(status);
            },
            onCandle: (c) => {
              if (!mountedRef.current) return;
              useMarketStore.getState().setLastPrice(c.close);
              callback(toKLineData(c));
            },
          });
          streamRef.current = stream;
          stream.connect();
          return;
        }

        // US Stocks real-time WebSocket (Finnhub / Alpaca IEX)
        if (mkt === 'us_stock' && (src.provider === 'finnhub' || src.provider === 'alpaca') && src.apiKey) {
          const usStream = new UsStockWsStream({
            provider: src.provider,
            symbol: sym,
            timeframe: tf,
            apiKey: src.apiKey,
            apiSecret: src.apiSecret,
            getSeedCandle: () => {
              const last = chart.getDataList().at(-1);
              return last
                ? {
                    timestamp: last.timestamp,
                    open: last.open,
                    high: last.high,
                    low: last.low,
                    close: last.close,
                    volume: last.volume ?? 0,
                  }
                : null;
            },
            fetchLatest: (limit) =>
              fetchMarketKlines({
                market: 'us_stock',
                provider: src.provider,
                symbol: sym,
                timeframe: tf,
                limit,
                apiKey: src.apiKey,
                apiSecret: src.apiSecret,
              }),
            onStatus: (status) => {
              if (mountedRef.current) useMarketStore.getState().setConnStatus(status);
            },
            onAuthError: (msg) => {
              if (mountedRef.current) useMarketStore.getState().setErrorMessage(msg);
            },
            onCandle: (c) => {
              if (!mountedRef.current) return;
              useMarketStore.getState().setLastPrice(c.close);
              callback(toKLineData(c));
            },
          });
          usStreamRef.current = usStream;
          usStream.connect();
          return;
        }

        // Non-24/7 REST polling markets (Yahoo / Polygon / Eastmoney / Custom Bridge)
        pollTimerRef.current = setInterval(() => {
          void fetchMarketKlines({
            market: mkt,
            provider: src.provider,
            symbol: sym,
            timeframe: tf,
            limit: 3,
            apiKey: src.apiKey,
            apiSecret: src.apiSecret,
            customBaseUrl: src.customBaseUrl,
          })
            .then((bars) => {
              if (!mountedRef.current) return;
              for (const c of bars) {
                useMarketStore.getState().setLastPrice(c.close);
                callback(toKLineData(c));
              }
            })
            .catch(() => {
              /* non-blocking: keep existing delayed/polling badge */
            });
        }, 30_000);
      },
      unsubscribeBar: () => {
        stopRealtime();
      },
    });

    // Default volume sub-pane
    chart.createIndicator({ name: 'VOL' }, false);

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
      onChange: syncUi,
    });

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

    return () => {
      mountedRef.current = false;
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      ro.disconnect();
      stopRealtime();
      resolveWaiters();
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

    // Clear all AI drawings on market / symbol / timeframe switch (preserves user drawings)
    if (prevTicker !== nextTicker || prevTf !== timeframe) {
      chart.removeOverlay({ groupId: AI_GROUP_ID });
      const present = new Set(chart.getIndicators().map((i) => i.name));
      useChartStore.getState().syncFromChart(
        INDICATOR_NAMES.filter((n): n is IndicatorName => present.has(n)),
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

  return (
    <div className="relative h-full w-full bg-[#0d1117]">
      <div ref={containerRef} className="h-full w-full" data-testid="kline-chart-container" />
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
