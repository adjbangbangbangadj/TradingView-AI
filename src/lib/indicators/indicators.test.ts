import { describe, expect, it } from 'vitest';
import { atr, ema, rsi, sma } from './core';
import { detectSwings, recentSwings } from './swings';
import type { Candle } from '../types';

const close = (i: number, c: number, spread = 1): Candle => ({
  timestamp: i * 60_000,
  open: c,
  high: c + spread,
  low: c - spread,
  close: c,
  volume: 1,
});

describe('sma', () => {
  it('computes rolling mean with null padding', () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });
});

describe('ema', () => {
  it('seeds with SMA then applies smoothing k=2/(n+1)', () => {
    const out = ema([1, 2, 3, 4, 5, 6], 3);
    expect(out.slice(0, 2)).toEqual([null, null]);
    expect(out[2]).toBeCloseTo(2, 10);
    expect(out[3]).toBeCloseTo(3, 10); // 4*0.5 + 2*0.5
    expect(out[4]).toBeCloseTo(4, 10);
    expect(out[5]).toBeCloseTo(5, 10);
  });
  it('returns all nulls when not enough data', () => {
    expect(ema([1, 2], 5)).toEqual([null, null]);
  });
  it('rejects invalid period', () => {
    expect(() => ema([1], 0)).toThrow();
  });
});

describe('rsi (Wilder)', () => {
  it('is 100 for monotonic rise and 0 for monotonic fall', () => {
    const up = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(rsi(up, 14).at(-1)).toBe(100);
    const down = up.slice().reverse();
    expect(rsi(down, 14).at(-1)).toBe(0);
  });
  it('matches classic Wilder reference value', () => {
    // StockCharts RSI tutorial sample. Their table shows 70.53 / 66.32 using rounded averages;
    // exact Wilder arithmetic gives 70.464 for the first value.
    const closes = [
      44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0,
      46.03, 46.41, 46.22, 45.64,
    ];
    const out = rsi(closes, 14);
    expect(out[13]).toBeNull();
    expect(out[14]).toBeCloseTo(70.464, 2);
    expect(out[15]).toBeCloseTo(66.32, 0);
  });
});

describe('atr (Wilder)', () => {
  it('equals constant range for constant-range bars', () => {
    const candles = Array.from({ length: 30 }, (_, i) => close(i, 100, 2));
    const out = atr(candles, 14);
    expect(out[12]).toBeNull();
    expect(out[13]).toBeCloseTo(4, 10);
    expect(out.at(-1)).toBeCloseTo(4, 10);
  });
  it('accounts for gaps via previous close', () => {
    const candles = [close(0, 100, 1), close(1, 110, 1)];
    // TR[1] = max(2, |111-100|, |109-100|) = 11 ; TR[0]=2 ; ATR(2)=6.5
    expect(atr(candles, 2)[1]).toBeCloseTo(6.5, 10);
  });
});

describe('swings', () => {
  const prices = [10, 11, 12, 15, 12, 11, 10, 8, 5, 8, 9, 10, 13, 11, 10, 9];
  const candles = prices.map((p, i) => close(i, p, 0.5));
  it('detects fractal highs and lows', () => {
    const s = detectSwings(candles, 3);
    expect(s.filter((x) => x.type === 'high').map((x) => x.index)).toEqual([3, 12]);
    expect(s.filter((x) => x.type === 'low').map((x) => x.index)).toEqual([8]);
    expect(s.find((x) => x.index === 3)!.price).toBe(15.5);
  });
  it('recentSwings caps the count', () => {
    const r = recentSwings(candles, 1, 3);
    expect(r.highs).toHaveLength(1);
    expect(r.highs[0]!.index).toBe(12);
    expect(r.lows[0]!.price).toBe(4.5);
  });
});
