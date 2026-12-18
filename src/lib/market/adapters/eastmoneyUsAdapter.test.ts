import { describe, expect, it } from 'vitest';
import {
  normalizeEastmoneyUsCandles,
  parseEastmoneyUsQuote,
} from './eastmoneyUsAdapter';
import { aggregateTradingDayCandles, resampleFixedMinutes } from '../aggregate';
import { alignCandleTimestamp, LiveCandleAggregator } from '../liveAggregator';
import { parseEastmoneyPushData } from '../stream/cnAShareRelay';

describe('eastmoneyUsAdapter normalization, resampling & f59 scaling', () => {
  it('converts Asia/Shanghai bar-close timestamps to canonical NY/UTC open timestamps (EST & final 16:00 bar)', () => {
    // 2026-12-17 EST (winter): 09:30 EST = 22:30 UTC+8, so first 1m bar closes at 22:31 UTC+8
    const rows1m = [
      '2026-12-17 22:31,326.550,325.480,326.655,325.320,811478',
      '2026-12-17 22:32,325.480,325.320,326.020,325.065,207292',
      '2026-12-17 22:33,325.320,326.660,326.950,325.310,307652',
    ];
    const bars1m = normalizeEastmoneyUsCandles(rows1m, '1m');
    expect(bars1m[0]!.timestamp).toBe(Date.parse('2026-12-17T22:30:00+08:00')); // 09:30 EST
    expect(bars1m[1]!.timestamp).toBe(Date.parse('2026-12-17T22:31:00+08:00'));

    // Resample 1m -> 2m & 3m deterministically
    const bars2m = resampleFixedMinutes(bars1m, 2, 'ny_session');
    expect(bars2m).toHaveLength(2);
    expect(bars2m[0]!.timestamp).toBe(Date.parse('2026-12-17T22:30:00+08:00'));
    expect(bars2m[0]!.open).toBe(326.55);
    expect(bars2m[0]!.close).toBe(325.32);
    expect(bars2m[0]!.volume).toBe(811478 + 207292);

    const bars3m = resampleFixedMinutes(bars1m, 3, 'ny_session');
    expect(bars3m).toHaveLength(1);
    expect(bars3m[0]!.high).toBe(326.95);
    expect(bars3m[0]!.low).toBe(325.065);
    expect(bars3m[0]!.volume).toBe(811478 + 207292 + 307652);

    // Final 1h bar closes at 16:00 EST = 05:00+08:00 next day -> opens at 15:30 EST (30 min wide)
    const rows1h = [
      '2026-12-18 04:30,328.71,328.93,329.40,327.95,6000000',
      '2026-12-18 05:00,328.93,328.73,329.10,328.50,3000000',
    ];
    const bars1h = normalizeEastmoneyUsCandles(rows1h, '1h');
    expect(bars1h[0]!.timestamp).toBe(Date.parse('2026-12-18T03:30:00+08:00')); // 14:30 EST
    expect(bars1h[1]!.timestamp).toBe(Date.parse('2026-12-18T04:30:00+08:00')); // 15:30 EST

    // 4h aggregation keeps NY session alignment
    const bars4h = aggregateTradingDayCandles(bars1h, 4, 'America/New_York');
    expect(bars4h).toHaveLength(1);
    expect(bars4h[0]!.volume).toBe(9000000);
  });

  it('scales f43 dynamically by f59=3 and preserves cached decimals across partial SSE diff frames', () => {
    const q = parseEastmoneyUsQuote(
      { data: { f43: 328730, f47: 62634391, f58: '苹果', f59: 3, f170: 66 } },
      3,
    );
    expect(q).toEqual({
      price: 328.73,
      dayVolume: 62634391,
      priceChangePercent: 0.66,
      displayName: '苹果',
      decimals: 3,
    });

    // First SSE frame has f59=3
    const f1 = parseEastmoneyPushData({ data: { f43: 328730, f47: 1000, f59: 3, f170: 66 } }, 3);
    expect(f1!.price).toBe(328.73);
    expect(f1!.decimals).toBe(3);

    // Subsequent diff frame omits f59 -> MUST use cached decimals=3 (NOT /100!)
    const f2 = parseEastmoneyPushData({ data: { f43: 328950, f47: 1250 } }, f1!.decimals);
    expect(f2!.price).toBe(328.95);
    expect(f2!.dayVolume).toBe(1250);

    // Verify LiveCandleAggregator merges day_cumulative into US 2m bucket cleanly
    const seedTs = alignCandleTimestamp('us_stock', '2m', Date.parse('2026-12-17T14:30:00Z'));
    const agg = new LiveCandleAggregator({
      market: 'us_stock',
      timeframe: '2m',
      seedCandle: { timestamp: seedTs, open: 328.5, high: 328.8, low: 328.4, close: 328.73, volume: 500 },
    });
    const b1 = agg.applyTick({
      type: 'tick',
      market: 'us_stock',
      symbol: 'AAPL',
      price: 328.73,
      timestamp: Date.parse('2026-12-17T14:30:30Z'),
      volume: 1000,
      volumeMode: 'day_cumulative',
    });
    expect(b1!.volume).toBe(500); // baseline established, no spike
    const b2 = agg.applyTick({
      type: 'tick',
      market: 'us_stock',
      symbol: 'AAPL',
      price: 328.95,
      timestamp: Date.parse('2026-12-17T14:31:15Z'),
      volume: 1250,
      volumeMode: 'day_cumulative',
    });
    expect(b2!.timestamp).toBe(seedTs);
    expect(b2!.close).toBe(328.95);
    expect(b2!.high).toBe(328.95);
    expect(b2!.volume).toBe(750); // 500 + (1250 - 1000)
  });
});
