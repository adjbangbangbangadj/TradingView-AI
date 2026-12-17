import { nanoid } from 'nanoid';
import type { BacktestSignalMarker, ChartController, ToolReceipt } from '../chart/controller';
import { fetchMarketKlines } from '../market/client';
import { excludeUnclosedLiveBar, runDeterministicBacktest } from './backtestEngine';
import type { BacktestConfig, CustomIndicatorDef } from './types';
import { getSandboxWorkerClient } from './workerClient';
import { useBacktestStore } from '../store/backtestStore';
import { useCustomIndicatorStore } from '../store/customIndicatorStore';
import { useDataSourceStore } from '../store/dataSourceStore';
import { useMarketStore } from '../store/marketStore';
import type { Candle } from '../types';

function formatLatestSummary(latest: Record<string, number | null>): string {
  const parts = Object.entries(latest)
    .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
    .map(([k, v]) => `${k}=${Number(v).toFixed(2)}`);
  return parts.join(', ');
}

function buildSignalMarkers(
  candles: readonly Candle[],
  trades: readonly {
    entryTimestamp: number;
    entryPrice: number;
    exitTimestamp: number;
    exitPrice: number;
    returnPct: number;
  }[],
  openPosition: { entryTimestamp: number; entryPrice: number } | null,
): BacktestSignalMarker[] {
  const barByTs = new Map<number, Candle>();
  for (const c of candles) barByTs.set(c.timestamp, c);

  const markers: BacktestSignalMarker[] = [];
  for (const t of trades) {
    const entryBar = barByTs.get(t.entryTimestamp);
    const exitBar = barByTs.get(t.exitTimestamp);
    markers.push({
      timestamp: t.entryTimestamp,
      price: entryBar ? entryBar.low : t.entryPrice,
      side: 'BUY',
      label: 'BUY',
    });
    const sign = t.returnPct >= 0 ? '+' : '';
    markers.push({
      timestamp: t.exitTimestamp,
      price: exitBar ? exitBar.high : t.exitPrice,
      side: 'SELL',
      label: `SELL ${sign}${t.returnPct.toFixed(1)}%`,
    });
  }
  if (openPosition) {
    const entryBar = barByTs.get(openPosition.entryTimestamp);
    markers.push({
      timestamp: openPosition.entryTimestamp,
      price: entryBar ? entryBar.low : openPosition.entryPrice,
      side: 'BUY',
      label: 'BUY(持仓)',
    });
  }
  return markers;
}

/**
 * Validate a custom indicator script inside the Web Worker sandbox, persist it in
 * customIndicatorStore, and mount it on KLineChart via Worker-to-Cache.
 */
export async function runAndMountCustomIndicator(
  controller: ChartController,
  input: Omit<CustomIndicatorDef, 'createdAt' | 'updatedAt' | 'enabled'> & { enabled?: boolean },
): Promise<ToolReceipt> {
  const candles = controller.getCandles();
  if (candles.length === 0) {
    return { ok: false, reason: '当前图表尚未加载 K 线数据，无法计算自定义指标。' };
  }

  const worker = getSandboxWorkerClient();
  const res = await worker.runIndicator({
    code: input.code,
    candles,
    figureKeys: input.figures.map((f) => f.key),
  });

  if (!res.ok) {
    useCustomIndicatorStore.getState().setRuntimeMeta(input.id, {
      error: res.error,
      durationMs: res.durationMs,
      updatedAt: Date.now(),
    });
    return { ok: false, reason: res.error };
  }

  const saved = useCustomIndicatorStore.getState().upsertIndicator({
    id: input.id,
    name: input.name,
    shortName: input.shortName,
    pane: input.pane,
    figures: input.figures,
    code: input.code,
    enabled: input.enabled ?? true,
  });

  useCustomIndicatorStore.getState().setRuntimeMeta(saved.id, {
    durationMs: res.durationMs,
    validBars: res.validBars,
    latest: res.latest,
    error: null,
    updatedAt: Date.now(),
  });

  if (!saved.enabled) {
    controller.unmountCustomIndicator(saved.id);
    return {
      ok: true,
      message: `自定义指标「${saved.name}」校验通过（已保存，当前隐藏）`,
      data: {
        id: saved.id,
        pane: saved.pane,
        validBars: res.validBars,
        totalBars: candles.length,
        latest: res.latest,
        durationMs: res.durationMs,
      },
    };
  }

  const mountReceipt = controller.mountCustomIndicator(saved, res.seriesByTs);
  if (!mountReceipt.ok) return mountReceipt;

  const latestStr = formatLatestSummary(res.latest);
  return {
    ok: true,
    overlayId: mountReceipt.overlayId,
    message: `自定义指标「${saved.name}」已挂载至${saved.pane === 'main' ? '主图' : '副图'}（有效 ${res.validBars}/${candles.length} 根${latestStr ? `，最新 ${latestStr}` : ''}）`,
    data: {
      id: saved.id,
      name: saved.name,
      pane: saved.pane,
      validBars: res.validBars,
      totalBars: candles.length,
      latest: res.latest,
      durationMs: res.durationMs,
    },
  };
}

/**
 * Recompute an already-mounted custom indicator inside the Web Worker and refresh its
 * klinecharts cache in-place via overrideIndicator (zero zoom reset / zero overlay flicker).
 */
export async function refreshMountedCustomIndicator(
  controller: ChartController,
  def: CustomIndicatorDef,
  candles: readonly Candle[],
): Promise<boolean> {
  if (!def.enabled || candles.length === 0) return false;
  const worker = getSandboxWorkerClient();
  const res = await worker.runIndicator({
    code: def.code,
    candles,
    figureKeys: def.figures.map((f) => f.key),
  });
  if (!res.ok) {
    useCustomIndicatorStore.getState().setRuntimeMeta(def.id, {
      error: res.error,
      durationMs: res.durationMs,
      updatedAt: Date.now(),
    });
    return false;
  }
  useCustomIndicatorStore.getState().setRuntimeMeta(def.id, {
    durationMs: res.durationMs,
    validBars: res.validBars,
    latest: res.latest,
    error: null,
    updatedAt: Date.now(),
  });
  const refreshed = controller.refreshCustomIndicator(def, res.seriesByTs);
  if (!refreshed) {
    const mounted = controller.mountCustomIndicator(def, res.seriesByTs);
    return mounted.ok;
  }
  return true;
}

/**
 * Execute a deterministic, one-off strategy backtest against an immutable closed-bar
 * historical snapshot (never re-runs on incoming SSE ticks).
 */
export async function executeLocalBacktest(
  controller: ChartController,
  config: BacktestConfig,
): Promise<ToolReceipt> {
  const backtestStore = useBacktestStore.getState();
  backtestStore.setRunning(true);
  backtestStore.setError(null);

  try {
    const { market, symbol, timeframe, liveCandle } = useMarketStore.getState();
    const src = useDataSourceStore.getState().getSourceForMarket(market);
    const barLimit = Math.min(500, Math.max(50, Math.round(config.barLimit || 500)));

    let rawBars = controller.getCandles();
    if (rawBars.length < barLimit) {
      try {
        const fetched = await fetchMarketKlines({
          market,
          provider: src.provider,
          symbol,
          timeframe,
          limit: barLimit,
          apiKey: src.apiKey,
          apiSecret: src.apiSecret,
          customBaseUrl: src.customBaseUrl,
        });
        if (fetched.length > rawBars.length) {
          rawBars = fetched;
        }
      } catch {
        // Gracefully fall back to currently loaded chart candles
      }
    }

    if (rawBars.length > barLimit) {
      rawBars = rawBars.slice(-barLimit);
    }

    const { snapshot, excludedLiveBar } = excludeUnclosedLiveBar(rawBars, timeframe, {
      liveCandleTimestamp: liveCandle?.timestamp ?? null,
    });

    if (snapshot.length < 10) {
      const reason = `可用已收盘历史 K 线不足（当前仅 ${snapshot.length} 根，至少需要 10 根）。`;
      backtestStore.setRunning(false);
      backtestStore.setError(reason);
      return { ok: false, reason };
    }

    const worker = getSandboxWorkerClient();
    const sim = await worker.runStrategy({
      code: config.code,
      candles: snapshot,
    });

    if (!sim.ok) {
      backtestStore.setRunning(false);
      backtestStore.setError(sim.error);
      return { ok: false, reason: sim.error };
    }

    const result = runDeterministicBacktest({
      id: nanoid(8),
      name: config.name,
      code: config.code,
      market,
      symbol,
      timeframe,
      candles: snapshot,
      signals: sim.signals,
      excludedLiveBar,
      initialCapital: config.initialCapital,
      feeBps: config.feeBps,
      slippageBps: config.slippageBps,
    });

    const markers = buildSignalMarkers(snapshot, result.trades, result.openPosition);
    controller.renderBacktestSignals(markers);
    backtestStore.setResult(result);

    const m = result.metrics;
    const recentTrades = result.trades.slice(-5).map((t) => ({
      entryDate: new Date(t.entryTimestamp).toISOString().slice(0, 16),
      exitDate: new Date(t.exitTimestamp).toISOString().slice(0, 16),
      entryPrice: t.entryPrice,
      exitPrice: t.exitPrice,
      returnPct: t.returnPct,
      barsHeld: t.barsHeld,
    }));

    return {
      ok: true,
      message: `策略「${result.name}」回测完成（${result.barsTested} 根已收盘 K 线，总收益 ${m.totalReturnPct >= 0 ? '+' : ''}${m.totalReturnPct}% / 胜率 ${m.winRatePct}% / 最大回撤 ${m.maxDrawdownPct}%）`,
      data: {
        name: result.name,
        market: result.market,
        symbol: result.symbol,
        timeframe: result.timeframe,
        barsTested: result.barsTested,
        excludedLiveBar: result.excludedLiveBar,
        dateRange: result.dateRange,
        config: result.config,
        metrics: result.metrics,
        openPosition: result.openPosition,
        recentTrades,
      },
    };
  } catch (e) {
    const reason = (e as Error).message || '回测执行失败';
    backtestStore.setRunning(false);
    backtestStore.setError(reason);
    return { ok: false, reason };
  }
}
