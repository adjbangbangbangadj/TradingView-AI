import { describe, expect, it } from 'vitest';
import { EarlyTickBuffer } from './earlyTickBuffer';
import { LiveCandleAggregator } from './liveAggregator';

describe('EarlyTickBuffer', () => {
  it('buffers early SSE ticks before history loads and merges them cleanly onto trailing candle', () => {
    const buf = new EarlyTickBuffer(5);
    const barTs = Math.floor(1_700_000_000_000 / 900_000) * 900_000;

    buf.push({
      type: 'tick',
      market: 'crypto',
      symbol: 'BTCUSDT',
      price: 105,
      timestamp: barTs + 10_000,
      volume: 2,
      volumeMode: 'tick_delta',
    });
    buf.push({
      type: 'tick',
      market: 'crypto',
      symbol: 'BTCUSDT',
      price: 98,
      timestamp: barTs + 20_000,
      volume: 3,
      volumeMode: 'tick_delta',
    });
    buf.push({
      type: 'tick',
      market: 'crypto',
      symbol: 'BTCUSDT',
      price: 103,
      timestamp: barTs + 30_000,
      volume: 1,
      volumeMode: 'tick_delta',
    });
    expect(buf.length).toBe(3);

    const agg = new LiveCandleAggregator({
      market: 'crypto',
      timeframe: '15m',
      seedCandle: { timestamp: barTs, open: 100, high: 102, low: 99, close: 101, volume: 10 },
    });

    const merged = buf.flushInto(agg);
    expect(buf.length).toBe(0);
    expect(merged).toEqual({
      timestamp: barTs,
      open: 100,
      high: 105,
      low: 98,
      close: 103,
      volume: 16,
    });
  });

  it('caps buffer size by dropping oldest ticks', () => {
    const buf = new EarlyTickBuffer(2);
    const barTs = Math.floor(1_700_000_000_000 / 900_000) * 900_000;
    for (const p of [101, 102, 103]) {
      buf.push({
        type: 'tick',
        market: 'crypto',
        symbol: 'BTCUSDT',
        price: p,
        timestamp: barTs + p * 1000,
        volume: 1,
        volumeMode: 'tick_delta',
      });
    }
    expect(buf.length).toBe(2);
    const agg = new LiveCandleAggregator({
      market: 'crypto',
      timeframe: '15m',
      seedCandle: { timestamp: barTs, open: 100, high: 100, low: 100, close: 100, volume: 0 },
    });
    const merged = buf.flushInto(agg);
    // Only 102 and 103 should have been applied (volume = 2)
    expect(merged?.volume).toBe(2);
    expect(merged?.close).toBe(103);
  });
});
