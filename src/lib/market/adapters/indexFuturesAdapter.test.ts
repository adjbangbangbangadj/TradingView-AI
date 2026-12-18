import { describe, expect, it } from 'vitest';
import { parseSinaCffexQuote } from './indexFuturesAdapter';
import { mapIndexFuturesInstrument, normalizeSymbolForMarket } from '../catalog';
import { alignCandleTimestamp } from '../liveAggregator';
import { getIndexFuturesSession } from '../stream/sessions';

describe('index_futures market catalog, sessions & alignment', () => {
  it('normalizes US, CN CFFEX, and HK index futures aliases accurately', () => {
    expect(normalizeSymbolForMarket('index_futures', 'mnq')).toBe('NQ');
    expect(normalizeSymbolForMarket('index_futures', 'sp500')).toBe('ES');
    expect(normalizeSymbolForMarket('index_futures', 'dow')).toBe('YM');
    expect(normalizeSymbolForMarket('index_futures', 'hs300')).toBe('IF');
    expect(normalizeSymbolForMarket('index_futures', 'ic0')).toBe('IC');
    expect(normalizeSymbolForMarket('index_futures', 'ihm')).toBe('IH');
    expect(normalizeSymbolForMarket('index_futures', 'zz1000')).toBe('IM');
    expect(normalizeSymbolForMarket('index_futures', 'hsi_m')).toBe('HSI');

    expect(mapIndexFuturesInstrument('NQ')).toEqual({
      symbol: 'NQ',
      secid: '103.NQ00Y',
      sinaCode: 'hf_NQ',
      region: 'us_23x5',
      displayName: '小型纳指100期货',
    });
    expect(mapIndexFuturesInstrument('IF')).toEqual({
      symbol: 'IF',
      secid: '220.IFM',
      sinaCode: 'CFF_RE_IF0',
      sinaInnerSymbol: 'IF0',
      region: 'cn_cffex',
      displayName: '沪深300股指主连',
    });
    expect(mapIndexFuturesInstrument('HSI')).toEqual({
      symbol: 'HSI',
      secid: '134.HSI_M',
      sinaCode: 'hf_HSI',
      region: 'hk_futures',
      displayName: '恒生指数期货主力',
    });

    const cffexBody =
      'var hq_str_CFF_RE_IF0="3926.000,3941.600,3908.200,3911.800,28071,110147480.200,136833.000,0.000,0.000,4296.600,3515.400,0.000,0.000,3906.400,3906.000,135719.000";';
    const q = parseSinaCffexQuote(cffexBody, 'CFF_RE_IF0');
    expect(q).toEqual({
      price: 3911.8,
      prevClose: 3906,
      priceChangePercent: 0.1485,
      volume: 28071,
    });
  });

  it('evaluates region-specific sessions for US 23x5, CN CFFEX, and HK T+1', () => {
    // 2026-12-18 10:00 Beijing (= Thu 21:00 EST) -> US open, CN open, HK open
    const friMorningCn = Date.parse('2026-12-18T10:00:00+08:00');
    expect(getIndexFuturesSession('us_23x5', friMorningCn)).toBe('open');
    expect(getIndexFuturesSession('cn_cffex', friMorningCn)).toBe('open');
    expect(getIndexFuturesSession('hk_futures', friMorningCn)).toBe('open');

    // 2026-12-18 12:30 Beijing -> CN lunch closed, HK lunch closed, US 23x5 open
    const friLunchCn = Date.parse('2026-12-18T12:30:00+08:00');
    expect(getIndexFuturesSession('us_23x5', friLunchCn)).toBe('open');
    expect(getIndexFuturesSession('cn_cffex', friLunchCn)).toBe('closed');
    expect(getIndexFuturesSession('hk_futures', friLunchCn)).toBe('closed');

    // 2026-12-18 20:00 HK -> HK night T+1 open, CN closed
    const friNightHk = Date.parse('2026-12-18T20:00:00+08:00');
    expect(getIndexFuturesSession('hk_futures', friNightHk)).toBe('open');
    expect(getIndexFuturesSession('cn_cffex', friNightHk)).toBe('closed');
  });

  it('aligns index_futures intraday timestamps to UTC open boundaries and 1d to China midnight', () => {
    expect(alignCandleTimestamp('index_futures', '15m', Date.parse('2026-12-18T04:23:45Z'))).toBe(
      Date.parse('2026-12-18T04:15:00Z'),
    );
    expect(alignCandleTimestamp('index_futures', '4h', Date.parse('2026-12-18T05:10:00Z'))).toBe(
      Date.parse('2026-12-18T04:00:00Z'),
    );
    expect(alignCandleTimestamp('index_futures', '1d', Date.parse('2026-12-18T14:30:00+08:00'))).toBe(
      Date.parse('2026-12-18T00:00:00+08:00'),
    );
  });
});
