import { describe, expect, it } from 'vitest';
import {
  aggregateUtc4hCandles,
  normalizeCommodityIntradayCandles,
  parseSinaCommodityQuote,
  parseSinaForexIntradayKlines,
} from './commodityAdapter';
import { mapCommodityInstrument, normalizeSymbolForMarket } from '../catalog';
import { alignCandleTimestamp } from '../liveAggregator';
import { getMarketSession } from '../stream/sessions';
import { TIMEFRAME_MS } from '../../types';

describe('commodity market catalog & adapter helpers', () => {
  it('normalizes spot gold/silver aliases and maps to Eastmoney/Sina specs', () => {
    expect(normalizeSymbolForMarket('commodity', 'xau/usd')).toBe('XAUUSD');
    expect(normalizeSymbolForMarket('commodity', 'gold')).toBe('XAUUSD');
    expect(normalizeSymbolForMarket('commodity', 'XAG')).toBe('XAGUSD');
    expect(normalizeSymbolForMarket('commodity', 'gc00y')).toBe('GC');
    expect(normalizeSymbolForMarket('commodity', 'usoil')).toBe('WTI');

    const xau = mapCommodityInstrument('XAU/USD');
    expect(xau).toEqual({
      symbol: 'XAUUSD',
      secid: '122.XAU',
      sinaCode: 'hf_XAU',
      sinaDailySymbol: 'XAU',
      displayName: '伦敦金（现货黄金）',
    });
  });

  it('parses Sina hf_XAU quote response accurately', () => {
    const body =
      'var hq_str_hf_XAU="3678.15,3694.650,3678.15,3678.50,3712.34,3676.57,11:21:00,3694.65,3697.62,0,0,0,2026-12-18,伦敦金（现货黄金）";';
    const q = parseSinaCommodityQuote(body, 'hf_XAU');
    expect(q).not.toBeNull();
    expect(q!.price).toBe(3678.15);
    expect(q!.prevClose).toBe(3694.65);
    expect(q!.priceChangePercent).toBeCloseTo(-0.4466, 3);
    expect(q!.displayName).toBe('伦敦金（现货黄金）');
  });

  it('normalizes Eastmoney intraday close times to UTC open times and aggregates 4h buckets', () => {
    // Eastmoney 1h bar closes at 08:00, 09:00, 10:00, 11:00 UTC+8 (= 00:00, 01:00, 02:00, 03:00 UTC)
    const raw1h = [
      { timestamp: Date.parse('2026-12-18T09:00:00+08:00'), open: 3690, high: 3695, low: 3688, close: 3692, volume: 10 },
      { timestamp: Date.parse('2026-12-18T10:00:00+08:00'), open: 3692, high: 3700, low: 3691, close: 3698, volume: 20 },
      { timestamp: Date.parse('2026-12-18T11:00:00+08:00'), open: 3698, high: 3705, low: 3694, close: 3702, volume: 15 },
      { timestamp: Date.parse('2026-12-18T12:00:00+08:00'), open: 3702, high: 3704, low: 3696, close: 3699, volume: 12 },
    ];
    const open1h = normalizeCommodityIntradayCandles(raw1h, TIMEFRAME_MS['1h']);
    expect(open1h[0]!.timestamp).toBe(Date.parse('2026-12-18T00:00:00Z'));
    expect(open1h[3]!.timestamp).toBe(Date.parse('2026-12-18T03:00:00Z'));

    const bars4h = aggregateUtc4hCandles(open1h);
    expect(bars4h).toHaveLength(1);
    expect(bars4h[0]).toEqual({
      timestamp: Date.parse('2026-12-18T00:00:00Z'),
      open: 3690,
      high: 3705,
      low: 3688,
      close: 3699,
      volume: 57,
    });

    // Live tick at 02:23 UTC aligns to the exact same 4h bucket
    expect(alignCandleTimestamp('commodity', '4h', Date.parse('2026-12-18T02:23:15Z'))).toBe(
      Date.parse('2026-12-18T00:00:00Z'),
    );
  });

  it('evaluates 23x5 international spot gold trading session in America/New_York', () => {
    // 2026-12-17 22:20 EST (Thu) -> open
    expect(getMarketSession('commodity', Date.parse('2026-12-18T03:20:00Z'))).toBe('open');
    // 2026-12-17 17:30 EST (Thu daily settlement break) -> closed
    expect(getMarketSession('commodity', Date.parse('2026-12-17T22:30:00Z'))).toBe('closed');
    // 2026-12-18 17:30 EST (Fri after close) -> closed
    expect(getMarketSession('commodity', Date.parse('2026-12-18T22:30:00Z'))).toBe('closed');
    // 2026-12-19 12:00 EST (Sat) -> closed
    expect(getMarketSession('commodity', Date.parse('2026-12-19T17:00:00Z'))).toBe('closed');
    // 2026-12-20 17:30 EST (Sun before open) -> closed
    expect(getMarketSession('commodity', Date.parse('2026-12-20T22:30:00Z'))).toBe('closed');
    // 2026-12-20 18:30 EST (Sun after open) -> open
    expect(getMarketSession('commodity', Date.parse('2026-12-20T23:30:00Z'))).toBe('open');
  });

  it('parses Sina Forex intraday fallback klines and restores scale>=5 precision for XAUUSD and XAGUSD', () => {
    const xau5m =
      'var _x=([{"d":"2026-12-18 14:50:00","o":"0.367600","l":"0.367392","h":"0.367730","c":"0.367532"}]);';
    const barsXau = parseSinaForexIntradayKlines(xau5m, 'XAUUSD', 5);
    expect(barsXau).toHaveLength(1);
    expect(barsXau[0]!.open).toBeCloseTo(3676.0, 2);
    expect(barsXau[0]!.close).toBeCloseTo(3675.32, 2);

    const xag5m =
      'var _x=([{"d":"2026-12-18 15:00:00","o":"0.428178","l":"0.427539","h":"0.428455","c":"0.427539"}]);';
    const barsXag = parseSinaForexIntradayKlines(xag5m, 'XAGUSD', 5);
    expect(barsXag).toHaveLength(1);
    expect(barsXag[0]!.open).toBeCloseTo(42.8178, 3);
  });
});
