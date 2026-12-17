import { describe, expect, it } from 'vitest';
import { excludeUnclosedLiveBar, runDeterministicBacktest } from '../lib/sandbox/backtestEngine';
import type { BacktestSignal } from '../lib/sandbox/types';
import type { Candle } from '../lib/types';

function makeSyntheticCandles(closes: number[]): Candle[] {
  const start = 1_700_000_000_000;
  return closes.map((close, i) => ({
    timestamp: start + i * 3_600_000,
    open: close,
    high: close * 1.01,
    low: close * 0.99,
    close,
    volume: 1000,
  }));
}

describe('Deterministic local strategy backtest engine', () => {
  it('computes exact return, fees, slippage, win rate, profit factor, avg win/loss ratio, and max drawdown', () => {
    // 8 synthetic bars:
    // Bar 0: 100 (HOLD)
    // Bar 1: 100 (BUY -> fill 100.05, fee 10, qty = 9990 / 100.05)
    // Bar 2: 110 (HOLD)
    // Bar 3: 120 (SELL -> fill 119.94, gross = qty * 119.94, exitFee = 0.1%, net ≈ 11964.04, +19.64%)
    // Bar 4: 120 (BUY -> fill 120.06, fee = 0.1%, qty = net*(1-0.001)/120.06)
    // Bar 5: 105 (HOLD -> intraday drawdown peak-to-trough!)
    // Bar 6: 108 (SELL -> fill 107.946, losing trade ≈ -10.27%)
    // Bar 7: 110 (HOLD -> flat)
    const closes = [100, 100, 110, 120, 120, 105, 108, 110];
    const candles = makeSyntheticCandles(closes);
    const signals: BacktestSignal[] = ['HOLD', 'BUY', 'HOLD', 'SELL', 'BUY', 'HOLD', 'SELL', 'HOLD'];

    const res = runDeterministicBacktest({
      id: 'bt-1',
      name: 'Synthetic Test',
      code: '// test',
      market: 'crypto',
      symbol: 'BTCUSDT',
      timeframe: '1h',
      candles,
      signals,
      excludedLiveBar: true,
      initialCapital: 10_000,
      feeBps: 10,
      slippageBps: 5,
    });

    // Exact hand calculation:
    const qty1 = (10_000 * (1 - 0.001)) / (100 * 1.0005);
    const net1 = qty1 * (120 * 0.9995) * (1 - 0.001);
    const pnl1 = net1 - 10_000;

    const qty2 = (net1 * (1 - 0.001)) / (120 * 1.0005);
    const equityAtBar5 = qty2 * 105; // trough while long after peak at bar 3 (net1)
    const net2 = qty2 * (108 * 0.9995) * (1 - 0.001);
    const pnl2 = net2 - net1;

    const expectedTotalReturnPct = ((net2 / 10_000) - 1) * 100;
    const expectedBhPct = ((110 / 100) - 1) * 100;
    const expectedMaxDdPct = ((net1 - equityAtBar5) / net1) * 100;
    const expectedPF = pnl1 / Math.abs(pnl2);

    expect(res.trades).toHaveLength(2);
    expect(res.openPosition).toBeNull();
    expect(res.equityCurve).toHaveLength(8);
    expect(res.metrics.totalTrades).toBe(2);
    expect(res.metrics.winningTrades).toBe(1);
    expect(res.metrics.losingTrades).toBe(1);
    expect(res.metrics.winRatePct).toBe(50);
    expect(res.metrics.totalReturnPct).toBeCloseTo(expectedTotalReturnPct, 2);
    expect(res.metrics.buyAndHoldPct).toBeCloseTo(expectedBhPct, 2);
    expect(res.metrics.maxDrawdownPct).toBeCloseTo(expectedMaxDdPct, 2);
    expect(res.metrics.profitFactor).toBeCloseTo(expectedPF, 2);
    expect(res.metrics.avgWinLossRatio).toBeCloseTo(expectedPF, 2);
    expect(res.trades[0]!.barsHeld).toBe(2);
    expect(res.trades[1]!.barsHeld).toBe(2);
  });

  it('ignores duplicate BUY while long and SELL while flat, and marks open position without fabricating a closed trade', () => {
    const candles = makeSyntheticCandles([100, 105, 110, 115, 120]);
    const signals: BacktestSignal[] = ['SELL', 'BUY', 'BUY', 'HOLD', 'HOLD'];

    const res = runDeterministicBacktest({
      id: 'bt-open',
      name: 'Open Position Test',
      code: '// test',
      market: 'us_stock',
      symbol: 'AAPL',
      timeframe: '1d',
      candles,
      signals,
      excludedLiveBar: false,
      initialCapital: 10_000,
      feeBps: 0,
      slippageBps: 0,
    });

    expect(res.trades).toHaveLength(0);
    expect(res.openPosition).not.toBeNull();
    expect(res.openPosition!.entryPrice).toBe(105);
    expect(res.openPosition!.markPrice).toBe(120);
    expect(res.metrics.totalReturnPct).toBeCloseTo(((120 / 105) - 1) * 100, 2);
  });

  it('excludes unclosed live bar when matching liveCandleTimestamp or within current open timeframe bucket', () => {
    const now = Date.UTC(2026, 11, 17, 10, 25, 0); // 10:25 UTC
    const candles: Candle[] = [
      { timestamp: Date.UTC(2026, 11, 17, 8, 0, 0), open: 1, high: 2, low: 1, close: 1.5, volume: 10 },
      { timestamp: Date.UTC(2026, 11, 17, 9, 0, 0), open: 1.5, high: 2, low: 1, close: 1.8, volume: 10 },
      { timestamp: Date.UTC(2026, 11, 17, 10, 0, 0), open: 1.8, high: 2, low: 1.7, close: 1.9, volume: 5 },
    ];

    const res1 = excludeUnclosedLiveBar(candles, '1h', { nowMs: now });
    expect(res1.excludedLiveBar).toBe(true);
    expect(res1.snapshot).toHaveLength(2);
    expect(res1.snapshot.at(-1)!.timestamp).toBe(Date.UTC(2026, 11, 17, 9, 0, 0));

    // When all bars are closed in the past (e.g., 12:30 UTC), none excluded
    const res2 = excludeUnclosedLiveBar(candles, '1h', { nowMs: Date.UTC(2026, 11, 17, 12, 30, 0) });
    expect(res2.excludedLiveBar).toBe(false);
    expect(res2.snapshot).toHaveLength(3);
  });
});
