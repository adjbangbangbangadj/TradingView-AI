import { TIMEFRAME_MS, type Candle, type MarketType, type Timeframe } from '../types';
import type {
  BacktestMetrics,
  BacktestResult,
  BacktestSignal,
  EquityPoint,
  OpenPositionSummary,
  TradeRecord,
} from './types';

function round(n: number, digits = 2): number {
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function formatDateIso(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

/**
 * Determine whether the last bar is still open (unclosed live bar) and exclude it
 * from backtest snapshots to prevent repainting.
 */
export function excludeUnclosedLiveBar(
  candles: readonly Candle[],
  timeframe: Timeframe,
  opts?: { nowMs?: number; liveCandleTimestamp?: number | null },
): { snapshot: Candle[]; excludedLiveBar: boolean } {
  if (candles.length <= 1) {
    return { snapshot: [...candles], excludedLiveBar: false };
  }
  const last = candles[candles.length - 1]!;
  const nowMs = opts?.nowMs ?? Date.now();
  const spanMs = TIMEFRAME_MS[timeframe];
  const matchesLiveTs =
    typeof opts?.liveCandleTimestamp === 'number' && last.timestamp === opts.liveCandleTimestamp;
  const stillInOpenBucket = last.timestamp <= nowMs && last.timestamp + spanMs > nowMs;

  if (matchesLiveTs || stillInOpenBucket) {
    return {
      snapshot: candles.slice(0, -1).map((c) => ({ ...c })),
      excludedLiveBar: true,
    };
  }
  return {
    snapshot: candles.map((c) => ({ ...c })),
    excludedLiveBar: false,
  };
}

export interface RunDeterministicBacktestInput {
  id: string;
  name: string;
  code: string;
  market: MarketType;
  symbol: string;
  timeframe: Timeframe;
  candles: readonly Candle[];
  signals: readonly BacktestSignal[];
  excludedLiveBar: boolean;
  initialCapital?: number;
  feeBps?: number;
  slippageBps?: number;
}

/**
 * Pure deterministic long-only causal strategy simulator.
 * Evaluates signals on bar close with configurable commission (`feeBps`) and slippage (`slippageBps`).
 */
export function runDeterministicBacktest(input: RunDeterministicBacktestInput): BacktestResult {
  const {
    id,
    name,
    code,
    market,
    symbol,
    timeframe,
    candles,
    signals,
    excludedLiveBar,
  } = input;

  const initialCapital = input.initialCapital ?? 10_000;
  const feeBps = input.feeBps ?? 10;
  const slippageBps = input.slippageBps ?? 5;

  if (candles.length < 2) {
    throw new Error('回测至少需要 2 根已收盘 K 线。');
  }
  if (signals.length !== candles.length) {
    throw new Error(`策略信号长度 (${signals.length}) 与 K 线数量 (${candles.length}) 不匹配。`);
  }

  const feeRate = feeBps / 10_000;
  const slipRate = slippageBps / 10_000;

  const firstClose = candles[0]!.close;
  const lastClose = candles[candles.length - 1]!.close;
  const bhUnits = firstClose > 0 ? initialCapital / firstClose : 0;

  let cash = initialCapital;
  let position: {
    entryIndex: number;
    entryTimestamp: number;
    entryPrice: number;
    quantity: number;
    entryFee: number;
    costBasis: number;
  } | null = null;

  const trades: TradeRecord[] = [];
  const equityCurve: EquityPoint[] = [];

  let peakEquity = initialCapital;
  let maxDrawdown = 0;

  for (let i = 0; i < candles.length; i++) {
    const bar = candles[i]!;
    const sig = signals[i] ?? 'HOLD';

    if (sig === 'BUY' && !position && cash > 0 && bar.close > 0) {
      const fillPrice = bar.close * (1 + slipRate);
      const entryFee = cash * feeRate;
      const netDeploy = Math.max(0, cash - entryFee);
      const quantity = netDeploy / fillPrice;
      position = {
        entryIndex: i,
        entryTimestamp: bar.timestamp,
        entryPrice: fillPrice,
        quantity,
        entryFee,
        costBasis: cash,
      };
      cash = 0;
    } else if (sig === 'SELL' && position && bar.close > 0) {
      const fillPrice = bar.close * (1 - slipRate);
      const grossProceeds = position.quantity * fillPrice;
      const exitFee = grossProceeds * feeRate;
      const netProceeds = Math.max(0, grossProceeds - exitFee);
      const pnl = netProceeds - position.costBasis;
      const returnPct = position.costBasis > 0 ? (pnl / position.costBasis) * 100 : 0;

      trades.push({
        index: trades.length + 1,
        entryTimestamp: position.entryTimestamp,
        entryPrice: round(position.entryPrice, 6),
        exitTimestamp: bar.timestamp,
        exitPrice: round(fillPrice, 6),
        quantity: round(position.quantity, 8),
        entryFee: round(position.entryFee, 4),
        exitFee: round(exitFee, 4),
        pnl: round(pnl, 2),
        returnPct: round(returnPct, 2),
        barsHeld: Math.max(1, i - position.entryIndex),
      });

      cash = netProceeds;
      position = null;
    }

    // Mark-to-market equity at bar close (reflecting potential exit slippage/fee only on actual fills;
    // open position marked cleanly at bar close)
    const equity = position ? position.quantity * bar.close : cash;
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;

    const bhEquity = bhUnits * bar.close;
    equityCurve.push({
      timestamp: bar.timestamp,
      equity: round(equity, 2),
      buyAndHoldEquity: round(bhEquity, 2),
      strategyReturnPct: round(((equity / initialCapital) - 1) * 100, 2),
      buyAndHoldReturnPct: round(((bhEquity / initialCapital) - 1) * 100, 2),
    });
  }

  let openPosition: OpenPositionSummary | null = null;
  if (position) {
    const lastBar = candles[candles.length - 1]!;
    const markValue = position.quantity * lastBar.close;
    const unrealizedPnl = markValue - position.costBasis;
    const unrealizedReturnPct =
      position.costBasis > 0 ? (unrealizedPnl / position.costBasis) * 100 : 0;
    openPosition = {
      entryTimestamp: position.entryTimestamp,
      entryPrice: round(position.entryPrice, 6),
      markTimestamp: lastBar.timestamp,
      markPrice: round(lastBar.close, 6),
      quantity: round(position.quantity, 8),
      unrealizedPnl: round(unrealizedPnl, 2),
      unrealizedReturnPct: round(unrealizedReturnPct, 2),
    };
  }

  const finalEquity = equityCurve[equityCurve.length - 1]!.equity;
  const totalReturnPct = ((finalEquity / initialCapital) - 1) * 100;
  const buyAndHoldPct = firstClose > 0 ? ((lastClose / firstClose) - 1) * 100 : 0;

  const winning = trades.filter((t) => t.pnl > 0);
  const losing = trades.filter((t) => t.pnl <= 0);
  const grossProfit = winning.reduce((s, t) => s + t.pnl, 0);
  const grossLossAbs = losing.reduce((s, t) => s + Math.abs(t.pnl), 0);

  const winRatePct = trades.length > 0 ? (winning.length / trades.length) * 100 : 0;
  const profitFactor =
    grossLossAbs > 0 ? round(grossProfit / grossLossAbs, 2) : grossProfit > 0 ? null : 0;

  const avgWin = winning.length > 0 ? grossProfit / winning.length : 0;
  const avgLoss = losing.length > 0 ? grossLossAbs / losing.length : 0;
  const avgWinLossRatio = avgLoss > 0 ? round(avgWin / avgLoss, 2) : avgWin > 0 ? null : 0;

  const metrics: BacktestMetrics = {
    initialCapital: round(initialCapital, 2),
    finalEquity: round(finalEquity, 2),
    totalReturnPct: round(totalReturnPct, 2),
    buyAndHoldPct: round(buyAndHoldPct, 2),
    excessReturnPct: round(totalReturnPct - buyAndHoldPct, 2),
    winRatePct: round(winRatePct, 2),
    profitFactor,
    avgWinLossRatio,
    maxDrawdownPct: round(maxDrawdown, 2),
    totalTrades: trades.length,
    winningTrades: winning.length,
    losingTrades: losing.length,
  };

  return {
    id,
    name,
    code,
    market,
    symbol,
    timeframe,
    barsTested: candles.length,
    excludedLiveBar,
    dateRange: {
      start: formatDateIso(candles[0]!.timestamp),
      end: formatDateIso(candles[candles.length - 1]!.timestamp),
    },
    config: { initialCapital, feeBps, slippageBps },
    metrics,
    trades,
    openPosition,
    equityCurve,
    createdAt: Date.now(),
  };
}
