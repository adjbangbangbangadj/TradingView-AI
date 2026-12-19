export const MARKETS = ['crypto', 'us_stock', 'cn_a_share', 'commodity', 'mt5', 'index_futures'] as const;
export type MarketType = (typeof MARKETS)[number];

export const PROVIDERS = [
  'binance',
  'okx',
  'eastmoney_us',
  'yahoo',
  'finnhub',
  'alpaca',
  'polygon',
  'eastmoney',
  'eastmoney_commodity',
  'eastmoney_futures',
  'custom_http',
  'mt5',
] as const;
export type ProviderId = (typeof PROVIDERS)[number];

export type RealtimeMode = 'ws' | 'poll' | 'eod';

export const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] as const;
export type SymbolId = string;

export const TIMEFRAMES = ['1m', '2m', '3m', '5m', '15m', '30m', '1h', '4h', '1d'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1m': 60_000,
  '2m': 2 * 60_000,
  '3m': 3 * 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '30m': 30 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
};

export interface MarketInstrument {
  market: MarketType;
  symbol: string;
  displayName?: string;
  providerId: ProviderId;
}

export interface Candle {
  /** open time, ms UTC */
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type ConnStatus =
  | 'connecting'
  | 'live'
  | 'polling'
  | 'delayed'
  | 'market_closed'
  | 'reconnecting'
  | 'offline';

export function isMarket(v: unknown): v is MarketType {
  return typeof v === 'string' && (MARKETS as readonly string[]).includes(v);
}

export function isProvider(v: unknown): v is ProviderId {
  return typeof v === 'string' && (PROVIDERS as readonly string[]).includes(v);
}

export function isSymbol(v: unknown): v is SymbolId {
  return typeof v === 'string' && /^[A-Za-z0-9._-]{1,20}$/.test(v.trim());
}

export function isTimeframe(v: unknown): v is Timeframe {
  return typeof v === 'string' && (TIMEFRAMES as readonly string[]).includes(v);
}
