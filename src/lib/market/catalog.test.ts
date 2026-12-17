import { describe, expect, it } from 'vitest';
import { isTimeframeSupported, mapAShareSecid, normalizeSymbolForMarket } from './catalog';
import { aggregateTradingDayCandles } from './aggregate';
import type { Candle } from '../types';

describe('market catalog & A-share prefix mapping', () => {
  it('maps Shanghai (6/9/5), Shenzhen (0/2/3), and Beijing (4/8) codes accurately', () => {
    expect(mapAShareSecid('600519')).toEqual({ marketPrefix: '1', exchange: 'SH', secid: '1.600519' });
    expect(mapAShareSecid('SH600519')).toEqual({ marketPrefix: '1', exchange: 'SH', secid: '1.600519' });
    expect(mapAShareSecid('600519.SH')).toEqual({ marketPrefix: '1', exchange: 'SH', secid: '1.600519' });
    expect(mapAShareSecid('000001')).toEqual({ marketPrefix: '0', exchange: 'SZ', secid: '0.000001' });
    expect(mapAShareSecid('300750.SZ')).toEqual({ marketPrefix: '0', exchange: 'SZ', secid: '0.300750' });
    expect(mapAShareSecid('830799')).toEqual({ marketPrefix: '0', exchange: 'BJ', secid: '0.830799' });
    expect(() => mapAShareSecid('AAPL')).toThrow();
  });

  it('normalizes symbols per market', () => {
    expect(normalizeSymbolForMarket('crypto', 'btc/usdt')).toBe('BTCUSDT');
    expect(normalizeSymbolForMarket('us_stock', ' brk.b ')).toBe('BRK.B');
    expect(normalizeSymbolForMarket('cn_a_share', 'sz300750')).toBe('300750');
    expect(normalizeSymbolForMarket('cn_a_share', '12345')).toBeNull();
  });

  it('disables 4h only for cn_a_share', () => {
    expect(isTimeframeSupported('cn_a_share', '4h')).toBe(false);
    expect(isTimeframeSupported('cn_a_share', '15m')).toBe(true);
    expect(isTimeframeSupported('cn_a_share', '1h')).toBe(true);
    expect(isTimeframeSupported('cn_a_share', '1d')).toBe(true);
    expect(isTimeframeSupported('us_stock', '4h')).toBe(true);
    expect(isTimeframeSupported('crypto', '4h')).toBe(true);
  });
});

describe('aggregateTradingDayCandles', () => {
  it('groups 1h bars into 4h session buckets without merging across trading days', () => {
    // 2026-01-05 NY EST (UTC-5): 09:30..15:30 -> 6 hourly bars (14:30Z..19:30Z)
    // Plus 2026-01-06 NY: 2 hourly bars (14:30Z, 15:30Z)
    const day1Start = Date.UTC(2026, 0, 5, 14, 30);
    const day2Start = Date.UTC(2026, 0, 6, 14, 30);
    const bars: Candle[] = [
      { timestamp: day1Start, open: 100, high: 105, low: 99, close: 102, volume: 10 },
      { timestamp: day1Start + 3_600_000, open: 102, high: 108, low: 101, close: 107, volume: 20 },
      { timestamp: day1Start + 7_200_000, open: 107, high: 109, low: 104, close: 105, volume: 15 },
      { timestamp: day1Start + 10_800_000, open: 105, high: 106, low: 98, close: 101, volume: 5 },
      // 5th & 6th bar on Day 1 -> 2nd bucket on Day 1
      { timestamp: day1Start + 14_400_000, open: 101, high: 103, low: 100, close: 102, volume: 8 },
      { timestamp: day1Start + 18_000_000, open: 102, high: 104, low: 101, close: 103, volume: 12 },
      // Day 2 -> fresh bucket
      { timestamp: day2Start, open: 110, high: 115, low: 109, close: 112, volume: 30 },
      { timestamp: day2Start + 3_600_000, open: 112, high: 116, low: 111, close: 114, volume: 25 },
    ];

    const agg = aggregateTradingDayCandles(bars, 4, 'America/New_York');
    expect(agg).toHaveLength(3);
    expect(agg[0]).toEqual({ timestamp: day1Start, open: 100, high: 109, low: 98, close: 101, volume: 50 });
    expect(agg[1]).toEqual({ timestamp: day1Start + 14_400_000, open: 101, high: 104, low: 100, close: 103, volume: 20 });
    expect(agg[2]).toEqual({ timestamp: day2Start, open: 110, high: 116, low: 109, close: 114, volume: 55 });
  });
});
