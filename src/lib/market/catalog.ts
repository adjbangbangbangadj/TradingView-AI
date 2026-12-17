import type { MarketType, ProviderId, RealtimeMode, Timeframe } from '../types';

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
    supportedTimeframes: ['15m', '1h', '4h', '1d'],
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
    defaultProvider: 'yahoo',
    providers: ['yahoo', 'finnhub', 'alpaca', 'polygon'],
    supportedTimeframes: ['15m', '1h', '4h', '1d'],
    defaultSymbol: 'AAPL',
    placeholder: '输入代码如 TSLA',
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
    supportedTimeframes: ['15m', '1h', '1d'],
    defaultSymbol: '600519',
    placeholder: '输入6位代码如 601318',
    watchlist: [
      { symbol: '600519', label: '600519 茅台', displayName: '贵州茅台' },
      { symbol: '000001', label: '000001 平安', displayName: '平安银行' },
      { symbol: '300750', label: '300750 宁德', displayName: '宁德时代' },
    ],
  },
};

export const PROVIDER_META: Record<
  ProviderId,
  { id: ProviderId; name: string; market: MarketType; realtimeMode: RealtimeMode; requiresKey: boolean }
> = {
  binance: { id: 'binance', name: 'Binance Public', market: 'crypto', realtimeMode: 'ws', requiresKey: false },
  okx: { id: 'okx', name: 'OKX Public WS', market: 'crypto', realtimeMode: 'ws', requiresKey: false },
  yahoo: { id: 'yahoo', name: 'Yahoo Finance (免费默认)', market: 'us_stock', realtimeMode: 'poll', requiresKey: false },
  finnhub: { id: 'finnhub', name: 'Finnhub (免费实时 WS)', market: 'us_stock', realtimeMode: 'ws', requiresKey: true },
  alpaca: { id: 'alpaca', name: 'Alpaca IEX (免费实时 WS)', market: 'us_stock', realtimeMode: 'ws', requiresKey: true },
  polygon: { id: 'polygon', name: 'Polygon.io (BYOD Key)', market: 'us_stock', realtimeMode: 'poll', requiresKey: true },
  eastmoney: { id: 'eastmoney', name: '东方财富公开行情 (前复权)', market: 'cn_a_share', realtimeMode: 'poll', requiresKey: false },
  custom_http: { id: 'custom_http', name: '本地自定义 HTTP 桥接 (AkShare)', market: 'cn_a_share', realtimeMode: 'poll', requiresKey: false },
};

export function isTimeframeSupported(market: MarketType, tf: Timeframe): boolean {
  return MARKET_META[market].supportedTimeframes.includes(tf);
}

/**
 * Normalize user-typed symbol per market. Returns null if invalid.
 */
export function normalizeSymbolForMarket(market: MarketType, raw: string): string | null {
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

export function getDisplayNameForSymbol(market: MarketType, symbol: string): string | undefined {
  return MARKET_META[market].watchlist.find((w) => w.symbol === symbol)?.displayName;
}

export function getPrecisionForInstrument(market: MarketType, symbol: string): { price: number; volume: number } {
  if (market === 'cn_a_share') return { price: 2, volume: 0 };
  if (market === 'us_stock') return { price: 2, volume: 0 };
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
    case '15m':
      return 'candle15m';
    case '1h':
      return 'candle1H';
    case '4h':
      return 'candle4H';
    case '1d':
      return 'candle1Dutc';
  }
}
