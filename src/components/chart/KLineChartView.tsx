'use client';

import { useEffect, useRef } from 'react';
import { dispose, init, type Chart, type DeepPartial, type KLineData, type Period, type Styles } from 'klinecharts';
import { useChartController } from './ChartControllerProvider';
import { createChartController, INDICATOR_NAMES, type IndicatorName } from '@/lib/chart/controller';
import { AI_GROUP_ID, registerAiOverlays } from '@/lib/chart/overlays';
import { fetch24hChangePct, fetchKlines } from '@/lib/market/binanceRest';
import { DEFAULT_WS_BASE, KlineStream } from '@/lib/market/binanceWs';
import { useChartStore } from '@/lib/store/chartStore';
import { useMarketStore } from '@/lib/store/marketStore';
import { isSymbol, type Candle, type SymbolId, type Timeframe } from '@/lib/types';

function toKLineData(c: Candle): KLineData {
  return { timestamp: c.timestamp, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume };
}

const PERIOD_MAP: Record<Timeframe, Period> = {
  '15m': { type: 'minute', span: 15 },
  '1h': { type: 'hour', span: 1 },
  '4h': { type: 'hour', span: 4 },
  '1d': { type: 'day', span: 1 },
};

const PRECISION_MAP: Record<SymbolId, { price: number; volume: number }> = {
  BTCUSDT: { price: 2, volume: 3 },
  ETHUSDT: { price: 2, volume: 3 },
  SOLUSDT: { price: 3, volume: 2 },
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
  const loadWaitersRef = useRef<Array<() => void>>([]);
  const mountedRef = useRef(true);

  const symbol = useMarketStore((s) => s.symbol);
  const timeframe = useMarketStore((s) => s.timeframe);
  const errorMessage = useMarketStore((s) => s.errorMessage);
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

    const stopStream = () => {
      if (streamRef.current) {
        streamRef.current.close();
        streamRef.current = null;
      }
    };

    chart.setDataLoader({
      getBars: async ({ type, timestamp, symbol: symInfo, period, callback }) => {
        const sym: SymbolId = isSymbol(symInfo.ticker) ? symInfo.ticker : 'BTCUSDT';
        const tf = periodToTimeframe(period);

        try {
          if (type === 'init' || type === 'update') {
            useMarketStore.getState().setErrorMessage(null);
            const [candles, change24h] = await Promise.all([
              fetchKlines(sym, tf, 500),
              fetch24hChangePct(sym),
            ]);
            if (!mountedRef.current) return;
            const last = candles.at(-1);
            if (last) useMarketStore.getState().setLastPrice(last.close);
            if (change24h !== null) useMarketStore.getState().setPriceChange24hPct(change24h);
            callback(candles.map(toKLineData), { backward: false, forward: candles.length >= 500 });
            resolveWaiters();
          } else if (type === 'forward' && timestamp !== null) {
            const qs = new URLSearchParams({
              symbol: sym,
              interval: tf,
              limit: '300',
              endTime: String(timestamp - 1),
            });
            const res = await fetch(`/api/market/klines?${qs.toString()}`, { cache: 'no-store' });
            const older = res.ok ? ((await res.json()) as Awaited<ReturnType<typeof fetchKlines>>) : [];
            if (!mountedRef.current) return;
            callback(older.map(toKLineData), { backward: false, forward: older.length >= 300 });
          } else {
            callback([], false);
          }
        } catch (e) {
          if (!mountedRef.current) return;
          useMarketStore.getState().setErrorMessage(`行情拉取失败：${(e as Error).message}`);
          callback([], false);
          resolveWaiters();
        }
      },
      subscribeBar: ({ symbol: symInfo, period, callback }) => {
        stopStream();
        const sym: SymbolId = isSymbol(symInfo.ticker) ? symInfo.ticker : 'BTCUSDT';
        const tf = periodToTimeframe(period);
        const stream = new KlineStream({
          symbol: sym,
          timeframe: tf,
          wsBase,
          fetchLatest: (limit) => fetchKlines(sym, tf, limit),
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
      },
      unsubscribeBar: () => {
        stopStream();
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
      onChange: syncUi,
    });

    registerController(controller);
    useChartStore.getState().setReady(true);
    syncUi();

    const initSym = useMarketStore.getState().symbol;
    const initTf = useMarketStore.getState().timeframe;
    const prec = PRECISION_MAP[initSym];
    chart.setSymbol({ ticker: initSym, pricePrecision: prec.price, volumePrecision: prec.volume });
    chart.setPeriod(PERIOD_MAP[initTf]);

    const ro = new ResizeObserver(() => {
      chartRef.current?.resize();
    });
    ro.observe(el);

    return () => {
      mountedRef.current = false;
      ro.disconnect();
      stopStream();
      resolveWaiters();
      registerController(null);
      useChartStore.getState().setReady(false);
      dispose(el);
      chartRef.current = null;
    };
  }, [registerController]);

  // React to symbol changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (chart.getSymbol()?.ticker === symbol) return;
    chart.removeOverlay({ groupId: AI_GROUP_ID });
    const prec = PRECISION_MAP[symbol];
    chart.setSymbol({ ticker: symbol, pricePrecision: prec.price, volumePrecision: prec.volume });
    const present = new Set(chart.getIndicators().map((i) => i.name));
    useChartStore.getState().syncFromChart(
      INDICATOR_NAMES.filter((n): n is IndicatorName => present.has(n)),
      0,
    );
  }, [symbol]);

  // React to timeframe changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const cur = chart.getPeriod();
    const target = PERIOD_MAP[timeframe];
    if (cur && cur.type === target.type && cur.span === target.span) return;
    chart.setPeriod(target);
  }, [timeframe]);

  return (
    <div className="relative h-full w-full bg-[#0d1117]">
      <div ref={containerRef} className="h-full w-full" data-testid="kline-chart-container" />
      {errorMessage && (
        <div className="pointer-events-auto absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-md border border-rose-500/40 bg-rose-950/90 px-3 py-1.5 text-xs text-rose-200 shadow-lg">
          {errorMessage}
        </div>
      )}
    </div>
  );
}
