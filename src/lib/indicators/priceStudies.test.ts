import { describe, expect, it } from 'vitest';
import { fairValueGaps, riskLevels, volumeWeightedPrices } from './priceStudies';

function bar(low: number, high = low, volume = 1, hour = 0) {
  return { low, high, close: (low + high) / 2, timestamp: hour * 3600000, volume };
}

describe('price studies', () => {
  it('keeps risk signed and computes both sets of targets', () => {
    for (const direction of [1, -1]) {
      const levels = riskLevels(100, 100 - 10 * direction);
      const ratios = [-1, 0, 1, 1.618, 1.88, 2, 2.618, 2.88, 3];
      expect(levels.map(l => l.ratio)).toEqual(ratios);
      levels.forEach((l, i) => expect(l.price).toBeCloseTo(100 + direction * 10 * ratios[i]!));
    }
    expect(riskLevels(100, 100)).toEqual([]);
    expect(riskLevels(NaN, 100)).toEqual([]);
  });
  it('waits for confirmation, distinguishes partial fill and records the first complete wick', () => {
    const bars = [bar(1, 2), bar(2, 8), bar(6, 7)];
    expect(fairValueGaps(bars)).toEqual([]);
    bars.push(bar(4, 7));
    expect(fairValueGaps(bars)[0]).toEqual({ from: 2, to: null, low: 2, high: 6, up: true });
    bars.push(bar(2, 7), bar(1, 9));
    expect(fairValueGaps(bars).find(g => g.from === 2)?.to).toBe(4);
  });
  it('handles bearish gaps, including a fill on the next candle', () => {
    expect(fairValueGaps([bar(7, 8), bar(2, 8), bar(3, 5), bar(2, 7)]))
      .toEqual([{ from: 2, to: 3, low: 5, high: 7, up: false }]);
  });
  it('uses HLC3, skips missing volume, and resets at the chosen boundary', () => {
    const bars = [bar(9, 11, 0), { ...bar(8, 14, 1, 1), close: 8 }, bar(12, 16, 3, 2), bar(5, 7, 1, 16)];
    expect(volumeWeightedPrices(bars, 480).map(v => v.value)).toEqual([null, 10, 13, 6]);
    expect(volumeWeightedPrices(bars).at(-1)?.value).toBeCloseTo(11.6);
    expect(volumeWeightedPrices([bar(8), bar(20, 20, 1, 24), bar(12, 12, 1, 744)], 0, true)
      .map(v => v.value)).toEqual([8, 14, 12]);
  });
});
