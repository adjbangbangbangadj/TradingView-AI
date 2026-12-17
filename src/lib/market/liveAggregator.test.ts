import { describe, expect, it } from 'vitest';
import { toOkxChannel, toOkxInstId } from './catalog';
import { alignCandleTimestamp, LiveCandleAggregator } from './liveAggregator';
import type { Candle } from '../types';

describe('OKX symbol & channel mapping', () => {
  it('maps Binance-style crypto pairs and timeframes to OKX v5 format', () => {
    expect(toOkxInstId('BTCUSDT')).toBe('BTC-USDT');
    expect(toOkxInstId('ETHUSDT')).toBe('ETH-USDT');
    expect(toOkxInstId('SOLUSDC')).toBe('SOL-USDC');
    expect(toOkxInstId('BTC-USDT')).toBe('BTC-USDT');
    expect(toOkxChannel('15m')).toBe('candle15m');
    expect(toOkxChannel('1h')).toBe('candle1H');
    expect(toOkxChannel('4h')).toBe('candle4H');
    expect(toOkxChannel('1d')).toBe('candle1Dutc');
  });
});

describe('alignCandleTimestamp across all 3 markets', () => {
  it('aligns Crypto bars to UTC open times (matching Binance & OKX)', () => {
    const ts = Date.parse('2026-12-17T10:22:30Z');
    expect(alignCandleTimestamp('crypto', '15m', ts)).toBe(Date.parse('2026-12-17T10:15:00Z'));
    expect(alignCandleTimestamp('crypto', '1h', ts)).toBe(Date.parse('2026-12-17T10:00:00Z'));
    expect(alignCandleTimestamp('crypto', '4h', ts)).toBe(Date.parse('2026-12-17T08:00:00Z'));
    expect(alignCandleTimestamp('crypto', '1d', ts)).toBe(Date.parse('2026-12-17T00:00:00Z'));
  });

  it('aligns US Stock bars to NY session open times (matching Yahoo Finance & 4h aggregator)', () => {
    // 2026-01-05 is EST (UTC-5): 09:30 NY = 14:30Z, 10:45 NY = 15:45Z, 14:10 NY = 19:10Z
    const ny1045 = Date.parse('2026-01-05T15:45:20Z');
    const ny1410 = Date.parse('2026-01-05T19:10:00Z');
    expect(alignCandleTimestamp('us_stock', '15m', ny1045)).toBe(Date.parse('2026-01-05T15:45:00Z'));
    expect(alignCandleTimestamp('us_stock', '1h', ny1045)).toBe(Date.parse('2026-01-05T15:30:00Z')); // 10:30 NY
    expect(alignCandleTimestamp('us_stock', '4h', ny1045)).toBe(Date.parse('2026-01-05T14:30:00Z')); // 09:30 NY
    expect(alignCandleTimestamp('us_stock', '4h', ny1410)).toBe(Date.parse('2026-01-05T18:30:00Z')); // 13:30 NY
    expect(alignCandleTimestamp('us_stock', '1d', ny1410)).toBe(Date.parse('2026-01-05T14:30:00Z')); // 09:30 NY
  });

  it('aligns CN A-Share bars to Eastmoney close-time session buckets (zero duplicate candles)', () => {
    // 15m morning & afternoon close boundaries in UTC+8
    expect(alignCandleTimestamp('cn_a_share', '15m', Date.parse('2026-12-17T09:31:00+08:00'))).toBe(
      Date.parse('2026-12-17T09:45:00+08:00'),
    );
    expect(alignCandleTimestamp('cn_a_share', '15m', Date.parse('2026-12-17T11:20:00+08:00'))).toBe(
      Date.parse('2026-12-17T11:30:00+08:00'),
    );
    expect(alignCandleTimestamp('cn_a_share', '15m', Date.parse('2026-12-17T13:05:00+08:00'))).toBe(
      Date.parse('2026-12-17T13:15:00+08:00'),
    );

    // 1h Eastmoney close boundaries: 10:30, 11:30, 14:00, 15:00
    expect(alignCandleTimestamp('cn_a_share', '1h', Date.parse('2026-12-17T09:40:00+08:00'))).toBe(
      Date.parse('2026-12-17T10:30:00+08:00'),
    );
    expect(alignCandleTimestamp('cn_a_share', '1h', Date.parse('2026-12-17T10:45:00+08:00'))).toBe(
      Date.parse('2026-12-17T11:30:00+08:00'),
    );
    expect(alignCandleTimestamp('cn_a_share', '1h', Date.parse('2026-12-17T13:20:00+08:00'))).toBe(
      Date.parse('2026-12-17T14:00:00+08:00'),
    );
    expect(alignCandleTimestamp('cn_a_share', '1h', Date.parse('2026-12-17T14:30:00+08:00'))).toBe(
      Date.parse('2026-12-17T15:00:00+08:00'),
    );

    // 1d Eastmoney date alignment: 00:00+08:00
    expect(alignCandleTimestamp('cn_a_share', '1d', Date.parse('2026-12-17T14:30:00+08:00'))).toBe(
      Date.parse('2026-12-17T00:00:00+08:00'),
    );
  });
});

describe('LiveCandleAggregator 3 volume modes & bar rollover', () => {
  it('bar_replace: directly updates OHLCV from exchange kline and rolls over cleanly', () => {
    const t0 = Date.parse('2026-12-17T10:00:00Z');
    const seed: Candle = { timestamp: t0, open: 45000, high: 45100, low: 44950, close: 45050, volume: 12 };
    const agg = new LiveCandleAggregator({ market: 'crypto', timeframe: '15m', seedCandle: seed });

    const u1 = agg.applyTick({
      type: 'tick',
      market: 'crypto',
      symbol: 'BTCUSDT',
      price: 45180,
      timestamp: t0 + 10_000,
      volume: 25,
      volumeMode: 'bar_replace',
      barOpen: 45000,
      barHigh: 45200,
      barLow: 44950,
      barTimestamp: t0,
    });
    expect(u1).toEqual({ timestamp: t0, open: 45000, high: 45200, low: 44950, close: 45180, volume: 25 });

    const t1 = t0 + 15 * 60_000;
    const u2 = agg.applyTick({
      type: 'tick',
      market: 'crypto',
      symbol: 'BTCUSDT',
      price: 45190,
      timestamp: t1 + 1000,
      volume: 3,
      volumeMode: 'bar_replace',
      barOpen: 45180,
      barHigh: 45195,
      barLow: 45175,
      barTimestamp: t1,
    });
    expect(u2).toEqual({ timestamp: t1, open: 45180, high: 45195, low: 45175, close: 45190, volume: 3 });

    // Stale tick from older bar ignored
    expect(
      agg.applyTick({
        type: 'tick',
        market: 'crypto',
        symbol: 'BTCUSDT',
        price: 44000,
        timestamp: t0 + 5000,
        volumeMode: 'bar_replace',
        barTimestamp: t0,
      }),
    ).toBeNull();
  });

  it('tick_delta: merges trade ticks into high/low/close/volume and rolls over on next 15m bucket', () => {
    const t0 = Date.parse('2026-01-05T15:00:00Z');
    const seed: Candle = { timestamp: t0, open: 200, high: 201, low: 199, close: 200.5, volume: 100 };
    const agg = new LiveCandleAggregator({ market: 'us_stock', timeframe: '15m', seedCandle: seed });

    const c1 = agg.applyTick({
      type: 'tick',
      market: 'us_stock',
      symbol: 'AAPL',
      price: 202.2,
      timestamp: t0 + 60_000,
      volume: 40,
      volumeMode: 'tick_delta',
    });
    expect(c1).toEqual({ timestamp: t0, open: 200, high: 202.2, low: 199, close: 202.2, volume: 140 });

    const c2 = agg.applyTick({
      type: 'tick',
      market: 'us_stock',
      symbol: 'AAPL',
      price: 203.1,
      timestamp: t0 + 16 * 60_000,
      volume: 15,
      volumeMode: 'tick_delta',
    });
    expect(c2).toEqual({
      timestamp: t0 + 15 * 60_000,
      open: 203.1,
      high: 203.1,
      low: 203.1,
      close: 203.1,
      volume: 15,
    });
  });

  it('day_cumulative: tracks baseline cleanly without blowing up intraday 15m bar volume', () => {
    // Historical Eastmoney 15m bar closing at 10:00+08:00
    const bucket1000 = Date.parse('2026-12-17T10:00:00+08:00');
    const seed: Candle = { timestamp: bucket1000, open: 1510, high: 1515, low: 1508, close: 1512, volume: 500 };
    const agg = new LiveCandleAggregator({ market: 'cn_a_share', timeframe: '15m', seedCandle: seed });

    // First live SSE tick at 09:52+08:00 carries day-cumulative volume 10000 -> sets baseline, delta=0 (no blowup!)
    const first = agg.applyTick({
      type: 'tick',
      market: 'cn_a_share',
      symbol: '600519',
      price: 1516,
      timestamp: Date.parse('2026-12-17T09:52:00+08:00'),
      volume: 10000,
      volumeMode: 'day_cumulative',
    });
    expect(first).toEqual({ timestamp: bucket1000, open: 1510, high: 1516, low: 1508, close: 1516, volume: 500 });

    // Second live SSE tick at 09:55+08:00 carries day-cumulative volume 10120 -> delta = +120
    const second = agg.applyTick({
      type: 'tick',
      market: 'cn_a_share',
      symbol: '600519',
      price: 1514,
      timestamp: Date.parse('2026-12-17T09:55:00+08:00'),
      volume: 10120,
      volumeMode: 'day_cumulative',
    });
    expect(second).toEqual({ timestamp: bucket1000, open: 1510, high: 1516, low: 1508, close: 1514, volume: 620 });

    // Third tick rolls into 10:15+08:00 bucket at 10:02+08:00 with day-cumulative volume 10180 -> new bar vol = 60
    const rolled = agg.applyTick({
      type: 'tick',
      market: 'cn_a_share',
      symbol: '600519',
      price: 1518,
      timestamp: Date.parse('2026-12-17T10:02:00+08:00'),
      volume: 10180,
      volumeMode: 'day_cumulative',
    });
    expect(rolled).toEqual({
      timestamp: Date.parse('2026-12-17T10:15:00+08:00'),
      open: 1518,
      high: 1518,
      low: 1518,
      close: 1518,
      volume: 60,
    });
  });
});
