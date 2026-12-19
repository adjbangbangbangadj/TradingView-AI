import { describe, expect, it, vi } from 'vitest';
import {
  aggregateUtc4hCandles,
  commodityAdapter,
  normalizeCommodityIntradayCandles,
  parseSinaCommodityQuote,
  parseSpotTrends,
  parseSinaForexIntradayKlines,
} from './commodityAdapter';
import { getPrecisionForInstrument, mapCommodityInstrument, normalizeSymbolForMarket } from '../catalog';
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

  it('keeps fractional metal quotes visible on the chart price axis', () => {
    expect(getPrecisionForInstrument('commodity', 'XAUUSD').price).toBe(3);
    expect(getPrecisionForInstrument('commodity', 'XAGUSD').price).toBe(4);
    expect(getPrecisionForInstrument('commodity', 'SI').price).toBe(3);
    expect(getPrecisionForInstrument('commodity', 'WTI').price).toBe(2);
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

  it('keeps a short 06:15 closing bar distinct from the full bar ending at 06:00', () => {
    const bars = ['06:00', '06:15'].map((t) => ({
      timestamp: Date.parse(`2026-12-12T${t}:00+08:00`),
      open: 3731, high: 3736, low: 3730, close: 3732, volume: 0,
    }));
    for (const tf of ['30m', '1h'] as const) {
      const result = normalizeCommodityIntradayCandles(bars, TIMEFRAME_MS[tf]);
      expect(result.map((c) => c.timestamp)).toEqual([
        bars[0]!.timestamp - TIMEFRAME_MS[tf], bars[0]!.timestamp,
      ]);
    }
  });

  it('uses the correct trading date across Beijing midnight, DST and New Year', () => {
    for (const [instant, tradingDay] of [
      ['2026-12-18T05:59:00+08:00', '2026-12-17'],
      ['2026-12-18T07:00:00+08:00', '2026-12-18'],
      ['2026-07-16T06:00:00+08:00', '2026-07-16'],
      ['2027-01-01T02:00:00+08:00', '2026-12-31'],
    ] as const) {
      expect(alignCandleTimestamp('commodity', '1d', Date.parse(instant)))
        .toBe(Date.parse(`${tradingDay}T00:00:00+08:00`));
    }
  });

  it('takes spot changes from the same daily series and never substitutes other feeds', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ data: { klines: [
      '2026-12-17,3657.34,3694.85,3719.07,3653.34,0',
      '2026-12-18,3696.90,3631.63,3712.43,3629.18,0',
    ] } })).mockResolvedValueOnce(Response.json({ data: { klines: [] } }))
      .mockResolvedValueOnce(Response.json({ data: null }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const ticker = await commodityAdapter.fetchTicker({ symbol: 'XAUUSD' });
      expect(ticker.previousClose).toBe(3694.85);
      expect(ticker.lastPrice).toBe(3631.63);
      expect(ticker.priceChangePercent).toBeCloseTo((3631.63 / 3694.85 - 1) * 100, 4);
      await expect(commodityAdapter.fetchKlines({ symbol: 'XAUUSD', timeframe: '1m', limit: 3 }))
        .rejects.toMatchObject({ code: 'EMPTY_DATA' });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      for (const [url] of fetchMock.mock.calls) expect(new URL(url).hostname.endsWith('.eastmoney.com')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses only complete, matching intraday rows and skips the opening marker', () => {
    const trends = [
      '2026-12-18 07:00,3696.90,3696.90,3696.90,3696.90,0',
      '2026-12-18 07:01,3696.90,3696.90,3696.90,3696.90,0',
      '2026-12-18 07:02,3696.90,3698.14,3698.62,3696.33,0',
    ];
    const data = { code: 'XAU', market: 122, trends };
    expect(parseSpotTrends({ data }, '122.XAU', '2m')).toEqual([{
      timestamp: Date.parse('2026-12-18T07:00:00+08:00'),
      open: 3696.90, high: 3698.62, low: 3696.33, close: 3698.14, volume: 0,
    }]);
    expect(parseSpotTrends({ data }, '122.XAG', '1m')).toEqual([]);
    expect(parseSpotTrends({ data }, '122.XAU', '4h')).toEqual([]);
    trends.splice(1, 1);
    expect(parseSpotTrends({ data }, '122.XAU', '1m')).toEqual([]);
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
