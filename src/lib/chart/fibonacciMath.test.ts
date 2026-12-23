import { describe, expect, it } from 'vitest';
import {
  computeFibChannel,
  computeFibExtension,
  computeFibRetracement,
  computeFibTimeZones,
  computeMeasureStats,
  computePositionPlan,
  enforcePositionPlanAnchorOrder,
  FIB_PRESETS,
  formatDurationCompact,
  projectBarIndexToX,
  snapToOHLC,
} from './fibonacciMath';

describe('computeFibRetracement', () => {
  it('computes classic linear retracement accurately (P1=ratio 1, P2=ratio 0)', () => {
    const res = computeFibRetracement(100, 200, { preset: 'classic' });
    expect(res.usedLogMode).toBe(false);
    const byRatio = Object.fromEntries(res.levels.map((l) => [l.ratio, l.price]));
    expect(byRatio[0]).toBeCloseTo(200, 6);
    expect(byRatio[0.382]).toBeCloseTo(161.8, 6);
    expect(byRatio[0.5]).toBeCloseTo(150, 6);
    expect(byRatio[0.618]).toBeCloseTo(138.2, 6);
    expect(byRatio[1]).toBeCloseTo(100, 6);
    expect(byRatio[1.618]).toBeCloseTo(38.2, 6);
  });

  it('supports price_action preset (negative ratios) and golden_zone preset', () => {
    const pa = computeFibRetracement(200, 100, { preset: 'price_action' });
    expect(pa.levels.map((l) => l.ratio)).toEqual([...FIB_PRESETS.price_action]);
    const negHalf = pa.levels.find((l) => l.ratio === -0.5)!;
    // price(r) = P2 + r * (P1 - P2) = 100 + (-0.5) * 100 = 50
    expect(negHalf.price).toBeCloseTo(50, 6);
    const ote = pa.levels.find((l) => l.ratio === 0.705)!;
    expect(ote.price).toBeCloseTo(170.5, 6);

    const gz = computeFibRetracement(100, 200, { preset: 'golden_zone' });
    expect(gz.levels.map((l) => l.ratio)).toEqual([0, 0.5, 0.618, 0.65, 1]);
  });

  it('swaps P1/P2 when reverse: true', () => {
    const rev = computeFibRetracement(100, 200, { ratios: [0, 0.382, 1], reverse: true });
    expect(rev.levels[0]!.price).toBeCloseTo(100, 6);
    expect(rev.levels[1]!.price).toBeCloseTo(138.2, 6);
    expect(rev.levels[2]!.price).toBeCloseTo(200, 6);
  });

  it('computes logarithmic retracement accurately and safely falls back to linear for non-positive prices', () => {
    const logRes = computeFibRetracement(100, 400, { ratios: [0, 0.5, 1], logMode: true });
    expect(logRes.usedLogMode).toBe(true);
    // Geometric mean of 100 and 400 is 200 (linear would be 250)
    expect(logRes.levels[0]!.price).toBeCloseTo(400, 6);
    expect(logRes.levels[1]!.price).toBeCloseTo(200, 6);
    expect(logRes.levels[2]!.price).toBeCloseTo(100, 6);

    const fallback = computeFibRetracement(0, 100, { ratios: [0.5], logMode: true });
    expect(fallback.usedLogMode).toBe(false);
    expect(fallback.levels[0]!.price).toBeCloseTo(50, 6);

    const negFallback = computeFibRetracement(-10, 100, { ratios: [0.5], logMode: true });
    expect(negFallback.usedLogMode).toBe(false);
    expect(negFallback.levels[0]!.price).toBeCloseTo(45, 6);
  });
});

describe('computeFibExtension', () => {
  it('computes linear 3-point trend-based extension (A, B, C)', () => {
    // A=100, B=200, C=150 => price(r) = 150 + r * 100
    const res = computeFibExtension(100, 200, 150);
    expect(res.usedLogMode).toBe(false);
    const byRatio = Object.fromEntries(res.levels.map((l) => [l.ratio, l.price]));
    expect(byRatio[0]).toBeCloseTo(150, 6);
    expect(byRatio[0.618]).toBeCloseTo(211.8, 6);
    expect(byRatio[1]).toBeCloseTo(250, 6);
    expect(byRatio[1.618]).toBeCloseTo(311.8, 6);
  });

  it('computes logarithmic extension and falls back safely on non-positive prices', () => {
    // A=100, B=200 (x2), C=150 => r=1 -> 300, r=2 -> 600
    const res = computeFibExtension(100, 200, 150, { ratios: [0, 1, 2], logMode: true });
    expect(res.usedLogMode).toBe(true);
    expect(res.levels[0]!.price).toBeCloseTo(150, 6);
    expect(res.levels[1]!.price).toBeCloseTo(300, 6);
    expect(res.levels[2]!.price).toBeCloseTo(600, 6);

    const fb = computeFibExtension(100, 200, 0, { ratios: [1], logMode: true });
    expect(fb.usedLogMode).toBe(false);
    expect(fb.levels[0]!.price).toBeCloseTo(100, 6);
  });
});

describe('computePositionPlan', () => {
  it('calculates long R:R, % move, risk amount, suggested qty, and notional accurately', () => {
    const m = computePositionPlan({
      side: 'long',
      entry: 100,
      stopLoss: 95,
      takeProfit: 115,
      accountSize: 20_000,
      riskPct: 1.5,
    });
    expect(m.valid).toBe(true);
    expect(m.riskAbs).toBeCloseTo(5, 6);
    expect(m.rewardAbs).toBeCloseTo(15, 6);
    expect(m.riskPctMove).toBeCloseTo(5, 6);
    expect(m.rewardPctMove).toBeCloseTo(15, 6);
    expect(m.rrRatio).toBeCloseTo(3, 6);
    expect(m.riskAmount).toBeCloseTo(300, 6);
    expect(m.suggestedQty).toBeCloseTo(60, 6);
    expect(m.positionNotional).toBeCloseTo(6000, 6);
  });

  it('calculates short R:R and position sizing accurately', () => {
    const m = computePositionPlan({
      side: 'short',
      entry: 100,
      stopLoss: 104,
      takeProfit: 90,
    });
    expect(m.valid).toBe(true);
    expect(m.accountSize).toBe(10_000);
    expect(m.riskPct).toBe(1);
    expect(m.riskAmount).toBe(100);
    expect(m.rrRatio).toBeCloseTo(2.5, 6);
    expect(m.suggestedQty).toBeCloseTo(25, 6);
    expect(m.positionNotional).toBeCloseTo(2500, 6);
  });

  it('returns null R:R when stop distance is zero or ordering is inverted', () => {
    expect(computePositionPlan({ side: 'long', entry: 100, stopLoss: 100, takeProfit: 110 }).rrRatio).toBeNull();
    expect(computePositionPlan({ side: 'long', entry: 100, stopLoss: 105, takeProfit: 110 }).rrRatio).toBeNull();
    expect(computePositionPlan({ side: 'short', entry: 100, stopLoss: 95, takeProfit: 90 }).rrRatio).toBeNull();
  });

  it('enforces anchor ordering & right-edge horizontal sync during drag', () => {
    const longPts = [
      { timestamp: 1000, dataIndex: 1, value: 100 },
      { timestamp: 5000, dataIndex: 5, value: 90 }, // inverted TP dragged below entry
      { timestamp: 3000, dataIndex: 3, value: 105 }, // inverted SL dragged above entry
    ];
    enforcePositionPlanAnchorOrder(longPts, 'long', 1);
    expect(longPts[1]!.value!).toBeGreaterThan(100);
    expect(longPts[2]!.value!).toBeLessThan(100);
    expect(longPts[2]!.timestamp).toBe(5000);
    expect(longPts[2]!.dataIndex).toBe(5);

    const shortPts = [
      { timestamp: 1000, dataIndex: 1, value: 100 },
      { timestamp: 4000, dataIndex: 4, value: 110 }, // inverted TP
      { timestamp: 6000, dataIndex: 6, value: 95 },  // inverted SL
    ];
    enforcePositionPlanAnchorOrder(shortPts, 'short', 2);
    expect(shortPts[1]!.value!).toBeLessThan(100);
    expect(shortPts[2]!.value!).toBeGreaterThan(100);
    expect(shortPts[1]!.timestamp).toBe(6000);
    expect(shortPts[1]!.dataIndex).toBe(6);
  });
});

describe('computeMeasureStats', () => {
  it('computes price diff, pct, barCount, durationMs, and totalVolume', () => {
    const bars = [
      { timestamp: 0, volume: 10 },
      { timestamp: 3_600_000, volume: 20 },
      { timestamp: 7_200_000, volume: 30 },
      { timestamp: 10_800_000, volume: 40 },
    ];
    const stats = computeMeasureStats(
      { dataIndex: 0, timestamp: 0, value: 100 },
      { dataIndex: 3, timestamp: 10_800_000, value: 120 },
      bars,
    );
    expect(stats.priceDiff).toBeCloseTo(20, 6);
    expect(stats.priceDiffPct).toBeCloseTo(20, 6);
    expect(stats.barCount).toBe(3);
    expect(stats.durationMs).toBe(10_800_000);
    expect(stats.totalVolume).toBe(100);
    expect(formatDurationCompact(stats.durationMs)).toBe('3时');
  });
});

describe('snapToOHLC', () => {
  const candle = { open: 102, high: 110, low: 90, close: 98 };

  it('respects off / weak / strong modes', () => {
    expect(snapToOHLC(115, candle, 'off')).toBe(115);
    expect(snapToOHLC(115, candle, 'strong')).toBe(110);
    expect(snapToOHLC(85, candle, 'strong')).toBe(90);
    // Weak magnet outside sensitivity does NOT snap
    expect(snapToOHLC(115, candle, 'weak', { highPxDist: 30, sensitivityPx: 14 })).toBe(115);
    // Weak magnet inside sensitivity DOES snap
    expect(snapToOHLC(115, candle, 'weak', { highPxDist: 6, sensitivityPx: 14 })).toBe(110);
    // Inside candle range snaps to nearest of H/O/C/L
    expect(snapToOHLC(104, candle, 'strong')).toBe(102);
    expect(snapToOHLC(108, candle, 'strong')).toBe(110);
    expect(snapToOHLC(92, candle, 'strong')).toBe(90);
    expect(snapToOHLC(97, candle, 'strong')).toBe(98);
  });
});

describe('computeFibChannel (Phase 2)', () => {
  it('computes linear and log parallel channel prices at arbitrary bar indices', () => {
    const lin = computeFibChannel(
      { index: 0, price: 100 },
      { index: 10, price: 120 }, // slope = +2/bar
      { index: 5, price: 120 },  // baseline at 5 = 110 => offset = +10
      { ratios: [0, 0.5, 1] },
    );
    expect(lin.valid).toBe(true);
    expect(lin.usedLogMode).toBe(false);
    expect(lin.priceAt(20, 0)).toBeCloseTo(140, 6);
    expect(lin.priceAt(20, 0.5)).toBeCloseTo(145, 6);
    expect(lin.priceAt(20, 1)).toBeCloseTo(150, 6);

    const logCh = computeFibChannel(
      { index: 0, price: 100 },
      { index: 10, price: 400 },
      { index: 0, price: 200 },
      { ratios: [0, 0.5, 1], logMode: true },
    );
    expect(logCh.usedLogMode).toBe(true);
    // At index 5: geometric mean of 100 & 400 = 200; r=1 doubles it => 400
    expect(logCh.priceAt(5, 0)).toBeCloseTo(200, 5);
    expect(logCh.priceAt(5, 1)).toBeCloseTo(400, 5);

    // Vertical anchor i1 === i2 safely returns valid: false
    expect(
      computeFibChannel({ index: 5, price: 100 }, { index: 5, price: 120 }, { index: 8, price: 130 }).valid,
    ).toBe(false);
  });
});

describe('computeFibTimeZones & projectBarIndexToX (Phase 2)', () => {
  it('computes bar-index sequence strictly and projects into future blank canvas area', () => {
    const marks = computeFibTimeZones(10, 12, { sequence: [0, 1, 2, 3, 5, 8], lastBarIndex: 20 });
    expect(marks.map((m) => m.barIndex)).toEqual([10, 12, 14, 16, 20, 26]);
    expect(marks.at(-1)!.isFuture).toBe(true);
    expect(marks[4]!.isFuture).toBe(false);

    // Fallback extrapolation when convertToPixel returns NaN for future bar
    const x = projectBarIndexToX(25, 20, (idx) => (idx <= 20 ? idx * 10 : Number.NaN));
    expect(x).toBe(250);
    // Direct native extrapolation when supported (klinecharts v10.1.1 behavior)
    expect(projectBarIndexToX(25, 20, (idx) => idx * 12)).toBe(300);
  });
});
