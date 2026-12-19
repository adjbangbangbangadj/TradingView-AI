import { MARKETS, type MarketType, type ProviderId } from '../types';
import { MARKET_META, normalizeSymbolForMarket, type WatchlistPreset } from './catalog';

export const CATEGORIES = ['贵金属', '能源', '外汇', '加密货币', '美股', 'A 股', '股指期货'] as const;
export type Category = typeof CATEGORIES[number];
export type Instrument = WatchlistPreset & { market: MarketType; category: Category; key: string };

export type WatchFilter = '全部' | '自选' | Category;

const byMarket = {
  crypto: '加密货币', us_stock: '美股', cn_a_share: 'A 股', index_futures: '股指期货',
} as const;

export function categoryFor(market: MarketType, symbol: string): Category {
  if (market !== 'mt5' && market !== 'commodity') return byMarket[market];
  if (/^(WTI|USOUSD|UKOUSD|CL-OIL|USOIL|UKOIL|BRENT|XTI|XBR)/i.test(symbol)) return '能源';
  if (/^(NAS100|US30|US500|SPX|GER40|HK50)/i.test(symbol)) return '股指期货';
  if (market === 'commodity' || /^(XAU|XAG|XPT|XPD|GOLD|SILVER)/i.test(symbol)) return '贵金属';
  if (/^(BTC|ETH|SOL|LTC|XRP|DOGE|ADA)/i.test(symbol)) return '加密货币';
  return '外汇';
}

export function instrument(market: MarketType, symbol: string): Instrument {
  const preset = MARKET_META[market].watchlist.find(w => w.symbol === symbol);
  return { market, symbol, key: market + ':' + symbol, category: categoryFor(market, symbol),
    label: preset?.label ?? symbol, displayName: preset?.displayName ?? symbol };
}

export const PRESETS = (['mt5', ...MARKETS.filter(m => m !== 'mt5')] as const)
  .flatMap(m => MARKET_META[m].watchlist.map(row => instrument(m, row.symbol)));

export function restoreFavorites(value: unknown): Instrument[] {
  if (!Array.isArray(value)) return [];
  const valid = new Map<string, Instrument>();
  for (const key of value) {
    if (typeof key !== 'string') continue;
    const market = MARKETS.find(m => key.startsWith(m + ':'));
    if (!market) continue;
    const symbol = normalizeSymbolForMarket(market, key.slice(market.length + 1));
    if (symbol && key === market + ':' + symbol) valid.set(key, instrument(market, symbol));
  }
  return [...valid.values()];
}

export function matchesQuery(item: Instrument, query: string) {
  const compact = (s: string) => s.toLowerCase().replace(/[\s/_.-]/g, '');
  const q = compact(query);
  if (!q) return !query.trim();
  if (item.market === 'commodity' && item.symbol === normalizeSymbolForMarket('commodity', query)) return true;
  if (item.market === 'index_futures' && item.symbol === normalizeSymbolForMarket('index_futures', query)) return true;
  if (item.market === 'cn_a_share' && item.symbol === normalizeSymbolForMarket('cn_a_share', query)) return true;
  return [item.symbol, item.displayName, item.label, item.category, item.market === 'mt5' ? 'MT5' : '']
    .some(v => compact(v).includes(q));
}

// A typed code is only a possible direct lookup, never an additional search hit.
export function directLookups(query: string, filter: WatchFilter): Instrument[] {
  if (!query.trim() || filter === '自选') return [];
  const targets: MarketType[] = ['us_stock', 'cn_a_share', 'crypto', 'mt5'];
  const result: Instrument[] = [];
  for (const target of targets) {
    const code = normalizeSymbolForMarket(target, query);
    if (!code) continue;
    if (target === 'crypto' && !/(USDT|BTC|ETH|USDC|USD|BNB)$/.test(code)) continue;
    if (target === 'us_stock' && filter === '全部' && (/^[A-Z]{6,}$/.test(code) || code.endsWith('.C'))) continue;
    if (target === 'mt5' && !/[A-Za-z]/.test(code)) continue;
    const item = instrument(target, code);
    if (filter === '全部' || filter === item.category) result.push(item);
  }
  return result;
}

export function sourceName(provider: ProviderId, symbol: string): string {
  const names: Record<ProviderId, string> = {
    mt5: 'MT5', binance: 'Binance', okx: 'OKX', eastmoney: '东财', eastmoney_us: '东财',
    eastmoney_commodity: ['XAUUSD', 'XAGUSD'].includes(symbol) ? '东财' : '公开行情',
    eastmoney_futures: '公开行情', custom_http: '自定义', polygon: 'Polygon',
    finnhub: 'Finnhub', yahoo: 'Yahoo', alpaca: 'Alpaca',
  };
  return names[provider];
}
