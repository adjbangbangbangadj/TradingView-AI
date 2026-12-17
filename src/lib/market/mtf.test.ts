import { describe, expect, it, vi } from 'vitest';
import {
  buildTimeframeDigest,
  computeMtfAlignment,
  fetchMtfSnapshot,
  getMtfTimeframes,
  MTF_AUX_BARS,
  serializeMtfDigest,
} from './mtf';
import type { Candle, Timeframe } from '../types';

function makeTrendCandles(direction: 'up' | 'down' | 'flat', count = 80): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const wave = Math.sin(i / 3) * 2;
    const base =
      direction === 'up'
        ? 100 + i * 1.2 + wave
        : direction === 'down'
          ? 250 - i * 1.2 + wave
          : 150 + wave;
    return {
      timestamp: 1_700_000_000_000 + i * 3_600_000,
      open: base - 0.5,
      high: base + 1.5,
      low: base - 1.5,
      close: base,
      volume: 100 + i,
    };
  });
}

describe('MTF timeframe selection & resonance digest', () => {
  it('selects 1d/4h/15m for crypto & us_stock, and strictly skips 4h for cn_a_share (1d/1h/15m)', () => {
    expect(getMtfTimeframes('crypto')).toEqual(['1d', '4h', '15m']);
    expect(getMtfTimeframes('us_stock')).toEqual(['1d', '4h', '15m']);
    expect(getMtfTimeframes('cn_a_share')).toEqual(['1d', '1h', '15m']);
    expect(getMtfTimeframes('cn_a_share')).not.toContain('4h');
  });

  it('deterministically classifies bullish/bearish bias and overall resonance alignment', () => {
    const d1 = buildTimeframeDigest('1d', makeTrendCandles('up'));
    const d2 = buildTimeframeDigest('4h', makeTrendCandles('up'));
    const d3 = buildTimeframeDigest('15m', makeTrendCandles('down'));

    expect(d1.bias).toBe('偏多');
    expect(d3.bias).toBe('偏空');
    expect(computeMtfAlignment([d1, d2, d1])).toBe('多头共振');
    expect(computeMtfAlignment([d3, d3, d3])).toBe('空头共振');
    expect(computeMtfAlignment([d1, d2, d3])).toBe('周期分歧');
  });

  it('deduplicates concurrent fetches, reuses active timeframe candles, and skips 4h for A-shares', async () => {
    const requested: Timeframe[] = [];
    const fetchKlines = vi.fn(async (tf: Timeframe) => {
      requested.push(tf);
      await new Promise((r) => setTimeout(r, 20));
      return makeTrendCandles('up');
    });

    const activeBars = makeTrendCandles('up');
    const [s1, s2] = await Promise.all([
      fetchMtfSnapshot({
        market: 'cn_a_share',
        symbol: '600519',
        provider: 'eastmoney',
        activeTimeframe: '1d',
        activeCandles: activeBars,
        fetchKlines,
      }),
      fetchMtfSnapshot({
        market: 'cn_a_share',
        symbol: '600519',
        provider: 'eastmoney',
        activeTimeframe: '1d',
        activeCandles: activeBars,
        fetchKlines,
      }),
    ]);

    expect(s1).toBe(s2); // exact same in-flight promise deduplicated
    expect(requested).toEqual(['1h', '15m']); // 1d reused from activeCandles, 4h NEVER requested!
    expect(s1.alignment).toBe('多头共振');

    // Token-safe serialization: active 1d has NO duplicate CSV; aux 1h/15m have <= 12 bars each
    const serialized = serializeMtfDigest(s1, '1d');
    expect(serialized).toContain('[1d · ACTIVE]');
    expect(serialized).toContain('[1h · AUX]');
    expect(serialized).toContain('[15m · AUX]');
    const csvBlocks = serialized.split('t,o,h,l,c,v\n').slice(1);
    expect(csvBlocks).toHaveLength(2); // only 2 auxiliary timeframes
    for (const block of csvBlocks) {
      const dataLines = block.split('\n').filter((l) => /^\d+,/.test(l));
      expect(dataLines.length).toBeLessThanOrEqual(MTF_AUX_BARS);
    }
  });
});
