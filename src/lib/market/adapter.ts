import { redactSecret } from '../ai/providerConfig';
import type { Candle, MarketType, ProviderId, RealtimeMode, Timeframe } from '../types';

export type MarketErrorCode =
  | 'INVALID_SYMBOL'
  | 'RATE_LIMITED'
  | 'AUTH_FAILED'
  | 'EMPTY_DATA'
  | 'UPSTREAM_ERROR'
  | 'UNSUPPORTED_TIMEFRAME'
  | 'INVALID_CONFIG';

export interface MarketErrorPayload {
  code: MarketErrorCode;
  message: string;
  provider: ProviderId;
}

export class MarketProviderError extends Error {
  readonly code: MarketErrorCode;
  readonly provider: ProviderId;
  readonly httpStatus: number;

  constructor(code: MarketErrorCode, message: string, provider: ProviderId, httpStatus = 502) {
    super(message);
    this.name = 'MarketProviderError';
    this.code = code;
    this.provider = provider;
    this.httpStatus = httpStatus;
  }

  toPayload(secret?: string, extraSecret?: string): MarketErrorPayload {
    let msg = redactSecret(this.message, secret);
    if (extraSecret) msg = redactSecret(msg, extraSecret);
    return {
      code: this.code,
      message: msg,
      provider: this.provider,
    };
  }
}

export interface AdapterCapabilities {
  providerId: ProviderId;
  market: MarketType;
  supportedTimeframes: readonly Timeframe[];
  realtimeMode: RealtimeMode;
  requiresKey?: boolean;
}

export interface FetchKlinesParams {
  symbol: string;
  timeframe: Timeframe;
  limit: number;
  endTime?: number;
  apiKey?: string;
  apiSecret?: string;
  feed?: 'iex' | 'sip';
  customBaseUrl?: string;
  signal?: AbortSignal;
}

export interface TickerSnapshot {
  previousClose?: number;
  lastPrice: number;
  priceChangePercent: number | null;
  displayName?: string;
  marketState?: 'open' | 'closed' | 'extended' | 'unknown';
}

export interface MarketAdapter {
  readonly capabilities: AdapterCapabilities;
  fetchKlines(params: FetchKlinesParams): Promise<Candle[]>;
  fetchTicker(params: Omit<FetchKlinesParams, 'timeframe' | 'limit' | 'endTime'>): Promise<TickerSnapshot>;
}
