import { describe, expect, it } from 'vitest';
import {
  ANCHORED_VWAP_OVERLAY,
  HARMONIC_XABCD_OVERLAY,
  HORIZONTAL_RAY_OVERLAY,
  POSITION_PLAN_OVERLAY,
  PRO_FIB_CHANNEL_OVERLAY,
  PRO_FIB_EXTENSION_OVERLAY,
  PRO_FIB_RETRACEMENT_OVERLAY,
  PRO_FRVP_OVERLAY,
  PRO_ZONE_BOX_OVERLAY,
} from '../chart/constants';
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

  it('serializes proFibRetracement, proFibExtension, and positionPlan summaries cleanly', () => {
    const richCtx = buildChartContext({
      symbol: 'BTCUSDT',
      timeframe: '1h',
      candles,
      overlays: [],
      userDrawings: [
        {
          id: 'f1',
          name: PRO_FIB_RETRACEMENT_OVERLAY,
          points: [
            { timestamp: candles[100]!.timestamp, value: 30000 },
            { timestamp: candles[120]!.timestamp, value: 31000 },
          ],
          config: { preset: 'classic', logMode: false, reverse: false },
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'e1',
          name: PRO_FIB_EXTENSION_OVERLAY,
          points: [
            { timestamp: candles[100]!.timestamp, value: 30000 },
            { timestamp: candles[110]!.timestamp, value: 31000 },
            { timestamp: candles[120]!.timestamp, value: 30500 },
          ],
          createdAt: 2,
          updatedAt: 2,
        },
        {
          id: 'p1',
          name: POSITION_PLAN_OVERLAY,
          points: [
            { timestamp: candles[130]!.timestamp, value: 30000 },
            { timestamp: candles[145]!.timestamp, value: 33000 },
            { timestamp: candles[145]!.timestamp, value: 29000 },
          ],
          config: { side: 'long', accountSize: 10_000, riskPct: 1 },
          createdAt: 3,
          updatedAt: 3,
        },
      ],
      priceChange24hPct: 2.0,
    });
    const text = serializeContext(richCtx);
    expect(text).toContain('专业斐波那契回撤');
    expect(text).toContain('0.618=30382');
    expect(text).toContain('FibExt(');
    expect(text).toContain('1.618=32118');
    expect(text).toContain('多头推演箱');
    expect(text).toContain('entry=30000');
    expect(text).toContain('SL=29000(-3.33%)');
    expect(text).toContain('TP=33000(+10.00%)');
    expect(text).toContain('R:R=1:3.00');
  });

  it('filters hidden timeframe drawings and serializes proFibChannel & harmonicXABCD', () => {
    const ctxP2 = buildChartContext({
      symbol: 'BTCUSDT',
      timeframe: '15m',
      candles,
      overlays: [],
      userDrawings: [
        {
          id: 'hidden_1h',
          name: 'horizontalStraightLine',
          points: [{ timestamp: candles[120]!.timestamp, value: 29999 }],
          config: { visibility: { mode: 'custom', timeframes: ['1h'] } },
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'ch1',
          name: PRO_FIB_CHANNEL_OVERLAY,
          points: [
            { timestamp: candles[150]!.timestamp, value: 30000 },
            { timestamp: candles[180]!.timestamp, value: 30600 },
            { timestamp: candles[160]!.timestamp, value: 30500 },
          ],
          createdAt: 2,
          updatedAt: 2,
        },
        {
          id: 'hx1',
          name: HARMONIC_XABCD_OVERLAY,
          points: [
            { timestamp: candles[150]!.timestamp, value: 100 },
            { timestamp: candles[160]!.timestamp, value: 200 },
            { timestamp: candles[170]!.timestamp, value: 138.2 },
            { timestamp: candles[180]!.timestamp, value: 176.4 },
            { timestamp: candles[190]!.timestamp, value: 121.4 },
          ],
          createdAt: 3,
          updatedAt: 3,
        },
      ],
      priceChange24hPct: 1.0,
    });
    const text = serializeContext(ctxP2);
    expect(text).not.toContain('29999'); // Hidden on 15m!
    expect(text).toContain('斐波那契通道');
    expect(text).toContain('看涨 Gartley');
    expect(text).toContain('PRZ=121.4');
  });

  it('serializes Phase 3A proFRVP, anchoredVwap, proZoneBox, and horizontalRay concisely', () => {
    const ctx3 = buildChartContext({
      symbol: 'BTCUSDT',
      timeframe: '15m',
      candles,
      overlays: [],
      userDrawings: [
        {
          id: 'frvp_c',
          name: PRO_FRVP_OVERLAY,
          points: [
            { timestamp: candles[120]!.timestamp, value: 29800 },
            { timestamp: candles[180]!.timestamp, value: 30600 },
          ],
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'av_c',
          name: ANCHORED_VWAP_OVERLAY,
          points: [{ timestamp: candles[150]!.timestamp, value: 30000 }],
          createdAt: 2,
          updatedAt: 2,
        },
        {
          id: 'zb_c',
          name: PRO_ZONE_BOX_OVERLAY,
          points: [
            { timestamp: candles[160]!.timestamp, value: 29900 },
            { timestamp: candles[170]!.timestamp, value: 30200 },
          ],
          config: { text: '4H需求区', zoneSide: 'demand' },
          createdAt: 3,
          updatedAt: 3,
        },
        {
          id: 'hr_c',
          name: HORIZONTAL_RAY_OVERLAY,
          points: [{ timestamp: candles[165]!.timestamp, value: 30500 }],
          config: { text: 'BOS突破位' },
          createdAt: 4,
          updatedAt: 4,
        },
      ],
      priceChange24hPct: 0.5,
    });
    const text = serializeContext(ctx3);
    expect(text).toContain('固定范围成交量分布');
    expect(text).toContain('POC=');
    expect(text).toContain('VAH=');
    expect(text).toContain('VAL=');
    expect(text).toContain('锚定VWAP');
    expect(text).toContain('成本=');
    expect(text).toContain('4H需求区');
    expect(text).toContain('BOS突破位');
  });
});
