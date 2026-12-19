import { describe, expect, it } from 'vitest';
import { useMarketStore } from '../store/marketStore';
import { MARKETS } from '../types';
import { MARKET_META } from './catalog';
import { CATEGORIES, PRESETS, directLookups, matchesQuery, restoreFavorites } from './watchlist';

describe('market watchlist', () => {
  it('lists all presets once, with MT5 instruments under their asset category', () => {
    const keys = MARKETS.flatMap(m => MARKET_META[m].watchlist.map(i => m + ':' + i.symbol));
    expect(PRESETS.map(i => i.key).sort()).toEqual(keys.sort());
    expect(new Set(PRESETS.map(i => i.key)).size).toBe(keys.length);
    expect(CATEGORIES).not.toContain('MT5');
    const mt = (category: string) => PRESETS.filter(i => i.category === category && i.market === 'mt5').map(i => i.symbol);
    expect(mt('贵金属')).toEqual(['XAUUSD.c', 'XAGUSD.c']);
    expect(mt('能源')).toEqual(['USOUSD.c', 'UKOUSD.c', 'CL-OIL.c']);
    expect(mt('加密货币')).toEqual(['BTCUSD.c']);
    expect(mt('外汇')).toEqual(['EURUSD', 'USDJPY', 'GBPUSD']);
  });
  it('matches Chinese names, exchange codes and symbols without merging sources', () => {
    const find = (q: string) => PRESETS.filter(item => matchesQuery(item, q)).map(i => i.key);
    expect(find('白银')).toContain('mt5:XAGUSD.c');
    expect(find('xag/usd')).toEqual(['mt5:XAGUSD.c', 'commodity:XAGUSD']);
    expect(find('XAUUSD.C')).toEqual(['mt5:XAUUSD.c']);
    expect(find('sh600519')).toEqual(['cn_a_share:600519']);
    expect(find('mnq')).toEqual(['index_futures:NQ']);
    expect(find('...')).toEqual([]);
  });
  it('checks custom codes and preserves broker case', () => {
    expect(directLookups('AUDJPY.pro', '外汇').map(i => i.key)).toEqual(['mt5:AUDJPY.pro']);
    expect(directLookups('tsla', '美股').map(i => i.key)).toEqual(['us_stock:TSLA']);
    expect(directLookups('bnb/usdt', '加密货币').map(i => i.key)).toEqual(['crypto:BNBUSDT']);
    expect(directLookups('?', '全部')).toEqual([]);
  });
  it('restores favorites without mixing equal codes, invalid values, or duplicates', () => {
    expect(restoreFavorites(['mt5:XAUUSD', 'commodity:XAUUSD', 'mt5:XAUUSD', 'mt5:../q', 4, 'wrong:foo'])
      .map(v => v.key)).toEqual(['mt5:XAUUSD', 'commodity:XAUUSD']);
  });
  it('selects a symbol in one notification and retains compatible periods', () => {
    const store = useMarketStore;
    const before = store.getState();
    store.setState({ market: 'crypto', symbol: 'BTCUSDT', timeframe: '4h', lastPrice: 42 });
    const keys: string[] = [];
    const off = store.subscribe(s => keys.push(s.market + ':' + s.symbol));
    try {
      before.setMarket('mt5', 'XAGUSD.c');
      expect(store.getState()).toMatchObject({ timeframe: '4h', lastPrice: null });
      before.setMarket('mt5', 'XAGUSD.c');
      before.setMarket('cn_a_share', '300750');
      expect(store.getState().timeframe).toBe('1d');
      expect(keys).toEqual(['mt5:XAGUSD.c', 'cn_a_share:300750']);
    } finally {
      off();
      store.setState(before, true);
    }
  });
});
