import { describe, expect, it } from 'vitest';
import { buildChartContext, candlesToCsv, fmt, serializeContext } from './contextSerializer';
import type { Candle } from '../types';

const candles: Candle[] = Array.from({ length: 200 }, (_, i) => {
  const c = 30000 + Math.sin(i / 5) * 500 + i;
  return { timestamp: 1_700_000_000_000 + i * 900_000, open: c - 10, high: c + 50, low: c - 50, close: c, volume: 12.5 + i };
});

describe('fmt', () => {
  it('trims trailing zeros', () => {
    expect(fmt(1.5, 4)).toBe('1.5');
    expect(fmt(2, 4)).toBe('2');
    expect(fmt(0.000123, 6)).toBe('0.000123');
    expect(fmt(null)).toBe('NA');
  });
});

describe('candlesToCsv', () => {
  it('caps rows at 150 and uses unix seconds', () => {
    const csv = candlesToCsv(candles);
    const lines = csv.split('\n');
    expect(lines[0]).toBe('t,o,h,l,c,v');
    expect(lines).toHaveLength(151);
    const first = lines[1]!.split(',');
    expect(Number(first[0])).toBe(Math.floor(candles[50]!.timestamp / 1000));
    expect(first).toHaveLength(6);
  });
});

describe('buildChartContext / serializeContext', () => {
  const ctx = buildChartContext({
    symbol: 'BTCUSDT',
    timeframe: '15m',
    candles,
    overlays: [{ id: 'a', kind: 'hline', source: 'ai', price: 30100, label: 'R1' }],
    priceChange24hPct: 1.234,
    now: new Date('2026-01-01T00:00:00Z'),
  });
  it('computes last-3 indicators and swings deterministically', () => {
    expect(ctx.indicators.ema20).toHaveLength(3);
    expect(ctx.indicators.rsi14.every((v) => v !== null)).toBe(true);
    expect(ctx.swings.highs.length).toBeLessThanOrEqual(3);
    expect(ctx.barCount).toBe(150);
    expect(ctx.currentPrice).toBe(candles.at(-1)!.close);
  });
  it('serializes to a stable text block', () => {
    const a = serializeContext(ctx);
    const b = serializeContext(ctx);
    expect(a).toBe(b);
    expect(a).toContain('symbol=BTCUSDT timeframe=15m');
    expect(a).toContain('change24h=1.23%');
    expect(a).toContain('[ai] hline 30100 "R1"');
    expect(a).toContain('t,o,h,l,c,v');
  });
});
