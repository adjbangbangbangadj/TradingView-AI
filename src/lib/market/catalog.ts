import { TIMEFRAMES, type MarketType, type ProviderId, type RealtimeMode, type Timeframe } from '../types';

const CN_A_SHARE_TIMEFRAMES: readonly Timeframe[] = TIMEFRAMES.filter((tf) => tf !== '4h');

export interface WatchlistPreset {
  symbol: string;
  label: string;
  displayName: string;
}

export interface MarketMeta {
  id: MarketType;
  label: string;
  shortLabel: string;
  defaultProvider: ProviderId;
  providers: readonly ProviderId[];
  supportedTimeframes: readonly Timeframe[];
  defaultSymbol: string;
  placeholder: string;
  watchlist: readonly WatchlistPreset[];
}

export const MARKET_META: Record<MarketType, MarketMeta> = {
  crypto: {
    id: 'crypto',
    label: '加密货币',
    shortLabel: 'Crypto',
    defaultProvider: 'binance',
    providers: ['binance', 'okx'],
    supportedTimeframes: TIMEFRAMES,
    defaultSymbol: 'BTCUSDT',
    placeholder: '输入币对如 BNBUSDT',
    watchlist: [
      { symbol: 'BTCUSDT', label: 'BTC/USDT', displayName: 'Bitcoin / USDT' },
      { symbol: 'ETHUSDT', label: 'ETH/USDT', displayName: 'Ethereum / USDT' },
      { symbol: 'SOLUSDT', label: 'SOL/USDT', displayName: 'Solana / USDT' },
    ],
  },
  us_stock: {
    id: 'us_stock',
    label: '美股',
    shortLabel: 'US',
    defaultProvider: 'eastmoney_us',
    providers: ['eastmoney_us', 'alpaca', 'polygon', 'yahoo', 'finnhub'],
    supportedTimeframes: TIMEFRAMES,
    defaultSymbol: 'AAPL',
    placeholder: '输入代码如 TSLA / BRK.B',
    watchlist: [
      { symbol: 'AAPL', label: 'AAPL', displayName: 'Apple Inc.' },
      { symbol: 'NVDA', label: 'NVDA', displayName: 'NVIDIA Corp.' },
      { symbol: 'MSFT', label: 'MSFT', displayName: 'Microsoft Corp.' },
      { symbol: 'SPY', label: 'SPY', displayName: 'SPDR S&P 500 ETF' },
    ],
  },
  cn_a_share: {
    id: 'cn_a_share',
    label: 'A 股',
    shortLabel: 'A股',
    defaultProvider: 'eastmoney',
    providers: ['eastmoney', 'custom_http'],
    supportedTimeframes: CN_A_SHARE_TIMEFRAMES,
    defaultSymbol: '600519',
    placeholder: '输入6位代码如 601318',
    watchlist: [
      { symbol: '600519', label: '600519 茅台', displayName: '贵州茅台' },
      { symbol: '000001', label: '000001 平安', displayName: '平安银行' },
      { symbol: '300750', label: '300750 宁德', displayName: '宁德时代' },
    ],
  },
  commodity: {
    id: 'commodity',
    label: '贵金属',
    shortLabel: '贵金属',
    defaultProvider: 'eastmoney_commodity',
    providers: ['eastmoney_commodity'],
    supportedTimeframes: TIMEFRAMES,
    defaultSymbol: 'XAUUSD',
    placeholder: '输入 XAUUSD / XAGUSD / GC',
    watchlist: [
      { symbol: 'XAUUSD', label: 'XAU/USD 现货黄金', displayName: '伦敦金（现货黄金）' },
      { symbol: 'XAGUSD', label: 'XAG/USD 现货白银', displayName: '伦敦银（现货白银）' },
      { symbol: 'GC', label: 'COMEX黄金', displayName: 'COMEX 黄金期货' },
      { symbol: 'SI', label: 'COMEX白银', displayName: 'COMEX 白银期货' },
      { symbol: 'WTI', label: 'WTI原油', displayName: 'NYMEX WTI 原油' },
    ],
  },
  mt5: {
    id: 'mt5',
    label: 'MT5',
    shortLabel: 'MT5',
    defaultProvider: 'mt5',
    providers: ['mt5'],
    supportedTimeframes: TIMEFRAMES,
    defaultSymbol: 'XAUUSD.c',
    placeholder: '终端完整代码',
    watchlist: [
      { symbol: 'XAUUSD.c', label: '黄金', displayName: '黄金兑美元' },
      { symbol: 'XAGUSD.c', label: '白银', displayName: '白银兑美元' },
      { symbol: 'USOUSD.c', label: 'WTI 现货', displayName: 'WTI 原油现货' },
      { symbol: 'UKOUSD.c', label: '布伦特现货', displayName: '布伦特原油现货' },
      { symbol: 'CL-OIL.c', label: '原油 CFD', displayName: '原油期货差价合约' },
      { symbol: 'BTCUSD.c', label: '比特币', displayName: '比特币兑美元' },
      { symbol: 'EURUSD', label: '欧美', displayName: '欧元兑美元' },
      { symbol: 'USDJPY', label: '美日', displayName: '美元兑日元' },
      { symbol: 'GBPUSD', label: '镑美', displayName: '英镑兑美元' },
    ],
  },
  index_futures: {
    id: 'index_futures',
    label: '股指期货',
    shortLabel: '股指',
    defaultProvider: 'eastmoney_futures',
    providers: ['eastmoney_futures'],
    supportedTimeframes: TIMEFRAMES,
    defaultSymbol: 'NQ',
    placeholder: '输入 NQ / ES / IF / HSI',
    watchlist: [
      { symbol: 'NQ', label: 'NQ 纳指', displayName: '小型纳指100期货' },
      { symbol: 'ES', label: 'ES 标普', displayName: '小型标普500期货' },
      { symbol: 'YM', label: 'YM 道指', displayName: '小型道指期货' },
      { symbol: 'IF', label: 'IF 沪深300', displayName: '沪深300股指主连' },
      { symbol: 'IC', label: 'IC 中证500', displayName: '中证500股指主连' },
      { symbol: 'IH', label: 'IH 上证50', displayName: '上证50股指主连' },
      { symbol: 'IM', label: 'IM 中证1000', displayName: '中证1000股指主连' },
      { symbol: 'HSI', label: 'HSI 恒指', displayName: '恒生指数期货主力' },
    ],
  },
};

export const PROVIDER_META: Record<
  ProviderId,
  { id: ProviderId; name: string; market: MarketType; realtimeMode: RealtimeMode; requiresKey: boolean }
> = {
  binance: { id: 'binance', name: 'Binance Public', market: 'crypto', realtimeMode: 'ws', requiresKey: false },
  mt5: { id: 'mt5', name: '本机 MetaTrader 5', market: 'mt5', realtimeMode: 'poll', requiresKey: false },
  okx: { id: 'okx', name: 'OKX Public WS', market: 'crypto', realtimeMode: 'ws', requiresKey: false },
  eastmoney_us: { id: 'eastmoney_us', name: '东方财富美股 (默认 · 免 Key 国内直连)', market: 'us_stock', realtimeMode: 'poll', requiresKey: false },
  alpaca: { id: 'alpaca', name: 'Alpaca Markets (免费 Key · 实时 IEX WS)', market: 'us_stock', realtimeMode: 'ws', requiresKey: true },
  polygon: { id: 'polygon', name: 'Polygon.io (BYOD Key)', market: 'us_stock', realtimeMode: 'poll', requiresKey: true },
  yahoo: { id: 'yahoo', name: 'Yahoo Finance (需代理备用)', market: 'us_stock', realtimeMode: 'poll', requiresKey: false },
  finnhub: { id: 'finnhub', name: 'Finnhub (免费实时 WS)', market: 'us_stock', realtimeMode: 'ws', requiresKey: true },
  eastmoney: { id: 'eastmoney', name: '东方财富公开行情 (前复权)', market: 'cn_a_share', realtimeMode: 'poll', requiresKey: false },
  eastmoney_commodity: { id: 'eastmoney_commodity', name: '国际贵金属/大宗 (免费默认)', market: 'commodity', realtimeMode: 'poll', requiresKey: false },
  eastmoney_futures: { id: 'eastmoney_futures', name: '全球/国内股指期货 (免费默认)', market: 'index_futures', realtimeMode: 'poll', requiresKey: false },
  custom_http: { id: 'custom_http', name: '本地自定义 HTTP 桥接 (AkShare)', market: 'cn_a_share', realtimeMode: 'poll', requiresKey: false },
};

export function isTimeframeSupported(market: MarketType, tf: Timeframe): boolean {
  return MARKET_META[market].supportedTimeframes.includes(tf);
}

/**
 * Normalize user-typed symbol per market. Returns null if invalid.
 */
export function normalizeSymbolForMarket(market: MarketType, raw: string): string | null {
  if (market === 'mt5') {
    const code = raw.trim();
    if (!/^[A-Za-z0-9._-]{1,20}$/.test(code)) return null;
    return MARKET_META.mt5.watchlist.find(w => w.symbol.toLowerCase() === code.toLowerCase())?.symbol ?? code;
  }
  const s = raw.trim().toUpperCase();
  if (!s) return null;

  if (market === 'crypto') {
    const clean = s.replace(/[/\-_\s]/g, '');
    if (!/^[A-Z0-9]{4,20}$/.test(clean)) return null;
    return clean;
  }

  if (market === 'us_stock') {
    if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(s)) return null;
    return s;
  }

  if (market === 'commodity') {
    const clean = s.replace(/[/\-_\s]/g, '');
    if (clean === 'XAU' || clean === 'XAUUSD' || clean === 'GOLD' || clean === 'LONDONGOLD') return 'XAUUSD';
    if (clean === 'XAG' || clean === 'XAGUSD' || clean === 'SILVER' || clean === 'LONDONSILVER') return 'XAGUSD';
    if (clean === 'GC' || clean === 'GC00Y' || clean === 'COMEXGOLD') return 'GC';
    if (clean === 'SI' || clean === 'SI00Y' || clean === 'COMEXSILVER') return 'SI';
    if (clean === 'WTI' || clean === 'CL' || clean === 'CL00Y' || clean === 'USOIL') return 'WTI';
    if (!/^[A-Z0-9]{2,12}$/.test(clean)) return null;
    return clean;
  }

  if (market === 'index_futures') {
    const clean = s.replace(/[/\-_\s]/g, '');
    if (clean === 'NQ' || clean === 'NQ00Y' || clean === 'MNQ' || clean === 'NASDAQ' || clean === 'NDX') return 'NQ';
    if (clean === 'ES' || clean === 'ES00Y' || clean === 'MES' || clean === 'SP500' || clean === 'SPX') return 'ES';
    if (clean === 'YM' || clean === 'YM00Y' || clean === 'MYM' || clean === 'DOW' || clean === 'DJI') return 'YM';
    if (clean === 'IF' || clean === 'IFM' || clean === 'IF0' || clean === 'HS300') return 'IF';
    if (clean === 'IC' || clean === 'ICM' || clean === 'IC0' || clean === 'ZZ500') return 'IC';
    if (clean === 'IH' || clean === 'IHM' || clean === 'IH0' || clean === 'SZ50') return 'IH';
    if (clean === 'IM' || clean === 'IMM' || clean === 'IM0' || clean === 'ZZ1000') return 'IM';
    if (clean === 'HSI' || clean === 'HSIM' || clean === 'HSI0') return 'HSI';
    if (!/^[A-Z0-9]{2,12}$/.test(clean)) return null;
    return clean;
  }

  // cn_a_share: accept "600519", "SH600519", "600519.SH", "sz000001", "1.600519"
  const stripped = s
    .replace(/^(SH|SZ|BJ)[._-]?/, '')
    .replace(/\.(SH|SZ|BJ|SS)$/, '')
    .replace(/^[01]\./, '');
  if (!/^\d{6}$/.test(stripped)) return null;
  return stripped;
}

/**
 * Map a 6-digit A-share code to Eastmoney `secid` (`1.` SH, `0.` SZ/BJ).
 */
export function mapAShareSecid(code: string): { marketPrefix: '1' | '0'; exchange: 'SH' | 'SZ' | 'BJ'; secid: string } {
  const clean = normalizeSymbolForMarket('cn_a_share', code);
  if (!clean) throw new Error(`Invalid A-share code: ${code}`);
  const first = clean[0]!;
  if (first === '6' || first === '9' || clean.startsWith('5')) {
    return { marketPrefix: '1', exchange: 'SH', secid: `1.${clean}` };
  }
  if (first === '4' || first === '8') {
    return { marketPrefix: '0', exchange: 'BJ', secid: `0.${clean}` };
  }
  return { marketPrefix: '0', exchange: 'SZ', secid: `0.${clean}` };
}

export interface CommodityInstrumentSpec {
  symbol: string;
  secid: string;
  sinaCode: string;
  sinaDailySymbol: string;
  displayName: string;
}

const COMMODITY_SPECS: Record<string, CommodityInstrumentSpec> = {
  XAUUSD: {
    symbol: 'XAUUSD',
    secid: '122.XAU',
    sinaCode: 'hf_XAU',
    sinaDailySymbol: 'XAU',
    displayName: '伦敦金（现货黄金）',
  },
  XAGUSD: {
    symbol: 'XAGUSD',
    secid: '122.XAG',
    sinaCode: 'hf_XAG',
    sinaDailySymbol: 'XAG',
    displayName: '伦敦银（现货白银）',
  },
  GC: {
    symbol: 'GC',
    secid: '101.GC00Y',
    sinaCode: 'hf_GC',
    sinaDailySymbol: 'GC',
    displayName: 'COMEX 黄金期货',
  },
  SI: {
    symbol: 'SI',
    secid: '101.SI00Y',
    sinaCode: 'hf_SI',
    sinaDailySymbol: 'SI',
    displayName: 'COMEX 白银期货',
  },
  WTI: {
    symbol: 'WTI',
    secid: '102.CL00Y',
    sinaCode: 'hf_CL',
    sinaDailySymbol: 'CL',
    displayName: 'NYMEX WTI 原油',
  },
};

export function isSpotMetal(symbol: string): boolean {
  return symbol === 'XAUUSD' || symbol === 'XAGUSD';
}

export function mapCommodityInstrument(raw: string): CommodityInstrumentSpec | null {
  const norm = normalizeSymbolForMarket('commodity', raw);
  if (!norm) return null;
  return COMMODITY_SPECS[norm] ?? null;
}

export type IndexFuturesRegion = 'us_23x5' | 'cn_cffex' | 'hk_futures';

export interface IndexFuturesInstrumentSpec {
  symbol: string;
  secid: string;
  sinaCode?: string;
  sinaInnerSymbol?: string;
  region: IndexFuturesRegion;
  displayName: string;
}

const INDEX_FUTURES_SPECS: Record<string, IndexFuturesInstrumentSpec> = {
  NQ: {
    symbol: 'NQ',
    secid: '103.NQ00Y',
    sinaCode: 'hf_NQ',
    region: 'us_23x5',
    displayName: '小型纳指100期货',
  },
  ES: {
    symbol: 'ES',
    secid: '103.ES00Y',
    sinaCode: 'hf_ES',
    region: 'us_23x5',
    displayName: '小型标普500期货',
  },
  YM: {
    symbol: 'YM',
    secid: '103.YM00Y',
    sinaCode: 'hf_YM',
    region: 'us_23x5',
    displayName: '小型道指期货',
  },
  IF: {
    symbol: 'IF',
    secid: '220.IFM',
    sinaCode: 'CFF_RE_IF0',
    sinaInnerSymbol: 'IF0',
    region: 'cn_cffex',
    displayName: '沪深300股指主连',
  },
  IC: {
    symbol: 'IC',
    secid: '220.ICM',
    sinaCode: 'CFF_RE_IC0',
    sinaInnerSymbol: 'IC0',
    region: 'cn_cffex',
    displayName: '中证500股指主连',
  },
  IH: {
    symbol: 'IH',
    secid: '220.IHM',
    sinaCode: 'CFF_RE_IH0',
    sinaInnerSymbol: 'IH0',
    region: 'cn_cffex',
    displayName: '上证50股指主连',
  },
  IM: {
    symbol: 'IM',
    secid: '220.IMM',
    sinaCode: 'CFF_RE_IM0',
    sinaInnerSymbol: 'IM0',
    region: 'cn_cffex',
    displayName: '中证1000股指主连',
  },
  HSI: {
    symbol: 'HSI',
    secid: '134.HSI_M',
    sinaCode: 'hf_HSI',
    region: 'hk_futures',
    displayName: '恒生指数期货主力',
  },
};

export function mapIndexFuturesInstrument(raw: string): IndexFuturesInstrumentSpec | null {
  const norm = normalizeSymbolForMarket('index_futures', raw);
  if (!norm) return null;
  return INDEX_FUTURES_SPECS[norm] ?? null;
}

export function getDisplayNameForSymbol(market: MarketType, symbol: string): string | undefined {
  return MARKET_META[market].watchlist.find((w) => w.symbol === symbol)?.displayName;
}

export function getPrecisionForInstrument(market: MarketType, symbol: string): { price: number; volume: number } {
  if (market === 'mt5') {
    const price = /^(XAUUSD|BTCUSD)\.c$/.test(symbol) ? 2
      : /^(XAGUSD|USOUSD|UKOUSD|CL-OIL)\.c$|JPY(\.c)?$/.test(symbol) ? 3 : 5;
    return { price, volume: 0 };
  }
  if (market === 'cn_a_share') return { price: 2, volume: 0 };
  if (market === 'us_stock') return { price: 2, volume: 0 };
  if (market === 'commodity') {
    // Preserve small changes in the live mid-price, especially on silver.
    if (symbol === 'XAGUSD') return { price: 4, volume: 0 };
    if (symbol === 'XAUUSD' || symbol === 'SI') return { price: 3, volume: 0 };
    return { price: 2, volume: 0 };
  }
  if (market === 'index_futures') {
    if (symbol === 'YM' || symbol === 'HSI') return { price: 0, volume: 0 };
    if (symbol === 'IF' || symbol === 'IC' || symbol === 'IH' || symbol === 'IM') return { price: 1, volume: 0 };
    return { price: 2, volume: 0 };
  }
  if (symbol === 'SOLUSDT') return { price: 3, volume: 2 };
  return { price: 2, volume: 3 };
}

/**
 * Convert a spot symbol like "BTCUSDT" -> "BTC-USDT" for OKX v5 public channels.
 */
export function toOkxInstId(symbol: string): string {
  const s = symbol.trim().toUpperCase();
  if (s.includes('-')) return s;
  for (const quote of ['USDT', 'USDC', 'USD', 'BTC', 'ETH']) {
    if (s.endsWith(quote) && s.length > quote.length) {
      return `${s.slice(0, -quote.length)}-${quote}`;
    }
  }
  return s;
}

/**
 * Map app timeframe to OKX public candle channel name (UTC-aligned daily bar matches Binance 1d).
 */
export function toOkxChannel(tf: Timeframe): string {
  switch (tf) {
    case '1m':
    case '2m':
      return 'candle1m';
    case '3m':
      return 'candle3m';
    case '5m':
      return 'candle5m';
    case '15m':
      return 'candle15m';
    case '30m':
      return 'candle30m';
    case '1h':
      return 'candle1H';
    case '4h':
      return 'candle4H';
    case '1d':
      return 'candle1Dutc';
  }
}
