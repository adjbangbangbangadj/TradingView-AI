import { describe, expect, it } from 'vitest';
import {
  clearVolumeProfileCaches,
  computeAnchoredVwap,
  computeFixedRangeVolumeProfile,
  deduplicatePathPoints,
  getCachedAnchoredVwap,
  getCachedVolumeProfile,
  type OhlcvBarLike,
} from './volumeProfileMath';

describe('computeFixedRangeVolumeProfile', () => {
  it('computes buy/sell split, POC, and 70% greedy Value Area (VAH/VAL)', () => {
    // Concentrate heavy volume around 104-106
    const bars: OhlcvBarLike[] = [
      { timestamp: 1000, open: 100, high: 102, low: 100, close: 101, volume: 10 }, // buy
      { timestamp: 2000, open: 104, high: 106, low: 104, close: 105, volume: 60 }, // buy (POC cluster)
      { timestamp: 3000, open: 106, high: 106, low: 104, close: 104.5, volume: 40 }, // sell (POC cluster)
      { timestamp: 4000, open: 108, high: 110, low: 108, close: 109, volume: 10 }, // buy
    ];
    const prof = computeFixedRangeVolumeProfile(bars, 0, 3, { rowCount: 10, valueAreaPct: 0.7 });
    expect(prof.valid).toBe(true);
    expect(prof.totalVolume).toBeCloseTo(120, 6);
    expect(prof.pocPrice).toBeGreaterThanOrEqual(104);
    expect(prof.pocPrice).toBeLessThanOrEqual(106);
    expect(prof.valPrice).toBeLessThanOrEqual(prof.pocPrice);
    expect(prof.vahPrice).toBeGreaterThanOrEqual(prof.pocPrice);

    const vaVol = prof.bins
      .filter((b) => b.inValueArea)
      .reduce((acc, b) => acc + b.totalVol, 0);
    expect(vaVol).toBeGreaterThanOrEqual(120 * 0.7 - 1e-6);

    const buySum = prof.bins.reduce((acc, b) => acc + b.buyVol, 0);
    const sellSum = prof.bins.reduce((acc, b) => acc + b.sellVol, 0);
    expect(buySum).toBeCloseTo(80, 6);
    expect(sellSum).toBeCloseTo(40, 6);
  });

  it('guards cleanly against empty bars, zero volume, single bar, and flat range (no NaN)', () => {
    expect(computeFixedRangeVolumeProfile([], 0, 0).valid).toBe(false);
    expect(
      computeFixedRangeVolumeProfile(
        [{ timestamp: 1, open: 100, high: 105, low: 95, close: 102, volume: 0 }],
        0,
        0,
      ).valid,
    ).toBe(false);

    const flat = computeFixedRangeVolumeProfile(
      [{ timestamp: 1, open: 100, high: 100, low: 100, close: 100, volume: 25 }],
      0,
      0,
    );
    expect(flat.valid).toBe(true);
    expect(flat.pocPrice).toBe(100);
    expect(flat.vahPrice).toBe(100);
    expect(flat.valPrice).toBe(100);
    expect(Number.isFinite(flat.pocPrice)).toBe(true);
  });

  it('caches FRVP results with timestamp anti-collision and invalidates on tail/timestamp changes', () => {
    clearVolumeProfileCaches();
    const barsA: OhlcvBarLike[] = [
      { timestamp: 1000, open: 100, high: 102, low: 100, close: 101, volume: 10 },
      { timestamp: 2000, open: 101, high: 104, low: 101, close: 103, volume: 20 },
    ];
    const r1 = getCachedVolumeProfile('ov1', barsA, 0, 1, { rowCount: 12 });
    const r2 = getCachedVolumeProfile('ov1', barsA, 0, 1, { rowCount: 12 });
    expect(r2).toBe(r1); // O(1) cache hit

    // Different timestamp (e.g. switched symbol/timeframe!) -> MUST recompute, NEVER return stale cache!
    const barsB: OhlcvBarLike[] = [
      { timestamp: 9000, open: 500, high: 510, low: 500, close: 505, volume: 10 },
      { timestamp: 10000, open: 505, high: 520, low: 505, close: 515, volume: 20 },
    ];
    const r3 = getCachedVolumeProfile('ov1', barsB, 0, 1, { rowCount: 12 });
    expect(r3).not.toBe(r1);
    expect(r3.minLow).toBe(500);
  });
});

describe('computeAnchoredVwap', () => {
  it('computes cumulative typical-price VWAP, ±1σ/±2σ bands, and carries forward zero-volume bars', () => {
    const bars: OhlcvBarLike[] = [
      { timestamp: 1000, open: 100, high: 103, low: 97, close: 100, volume: 10 }, // TP=100
      { timestamp: 2000, open: 100, high: 100, low: 100, close: 100, volume: 0 },  // zero vol -> carry forward
      { timestamp: 3000, open: 110, high: 113, low: 107, close: 110, volume: 10 }, // TP=110
    ];
    const res = computeAnchoredVwap(bars, 0, { stdevMultipliers: [1, 2] });
    expect(res).toHaveLength(3);
    expect(res[0]!.vwap).toBeCloseTo(100, 6);
    expect(res[0]!.stdev).toBeCloseTo(0, 6);
    // Zero-volume bar carries forward previous valid VWAP
    expect(res[1]!.vwap).toBeCloseTo(100, 6);
    // Bar 2: equal vol at TP=100 & TP=110 => mean=105, stdev=5
    expect(res[2]!.vwap).toBeCloseTo(105, 6);
    expect(res[2]!.stdev).toBeCloseTo(5, 6);
    expect(res[2]!.bands[1]!.upper).toBeCloseTo(110, 6);
    expect(res[2]!.bands[1]!.lower).toBeCloseTo(100, 6);
    expect(res[2]!.bands[2]!.upper).toBeCloseTo(115, 6);
    expect(res[2]!.bands[2]!.lower).toBeCloseTo(95, 6);

    clearVolumeProfileCaches();
    const c1 = getCachedAnchoredVwap('av1', bars, 0);
    const c2 = getCachedAnchoredVwap('av1', bars, 0);
    expect(c2).toBe(c1);
  });
});

describe('deduplicatePathPoints', () => {
  it('removes consecutive identical vertices created by double-click', () => {
    const pts = deduplicatePathPoints([
      { timestamp: 1000, value: 100 },
      { timestamp: 2000, value: 110 },
      { timestamp: 2000, value: 110 },
    ]);
    expect(pts).toHaveLength(2);
  });
});
