import type { MarketErrorPayload, TickerSnapshot } from './adapter';
import type { Candle, MarketType, ProviderId, Timeframe } from '../types';

export interface MarketRequestOptions {
  market: MarketType;
  provider: ProviderId;
  symbol: string;
  timeframe: Timeframe;
  limit?: number;
  endTime?: number;
  apiKey?: string;
  apiSecret?: string;
  feed?: 'iex' | 'sip';
  customBaseUrl?: string;
  signal?: AbortSignal;
}

function buildHeaders(
  apiKey?: string,
  apiSecret?: string,
  customBaseUrl?: string,
  feed?: 'iex' | 'sip',
): Record<string, string> {
  const h: Record<string, string> = {};
  if (apiKey?.trim()) h['x-provider-key'] = apiKey.trim();
  if (apiSecret?.trim()) h['x-provider-secret'] = apiSecret.trim();
  if (feed) h['x-provider-feed'] = feed;
  if (customBaseUrl?.trim()) h['x-provider-url'] = customBaseUrl.trim();
  return h;
}

export async function fetchMarketKlines(opts: MarketRequestOptions): Promise<Candle[]> {
  const qs = new URLSearchParams({
    market: opts.market,
    provider: opts.provider,
    symbol: opts.symbol,
    interval: opts.timeframe,
    limit: String(opts.limit ?? 500),
  });
  if (opts.endTime) qs.set('endTime', String(opts.endTime));

  const res = await fetch(`/api/market/klines?${qs.toString()}`, {
    headers: buildHeaders(opts.apiKey, opts.apiSecret, opts.customBaseUrl, opts.feed),
    cache: 'no-store',
    signal: opts.signal,
  });

  if (!res.ok) {
    let payload: Partial<MarketErrorPayload> | null = null;
    try {
      payload = (await res.json()) as Partial<MarketErrorPayload>;
    } catch {
      /* ignore */
    }
    throw new Error(payload?.message || `行情请求失败 (HTTP ${res.status})`);
  }

  return (await res.json()) as Candle[];
}

export async function fetchMarketTicker(
  opts: Omit<MarketRequestOptions, 'timeframe' | 'limit' | 'endTime'>,
): Promise<TickerSnapshot | null> {
  const qs = new URLSearchParams({
    market: opts.market,
    provider: opts.provider,
    symbol: opts.symbol,
  });

  try {
    const res = await fetch(`/api/market/ticker?${qs.toString()}`, {
      headers: buildHeaders(opts.apiKey, opts.apiSecret, opts.customBaseUrl, opts.feed),
      cache: 'no-store',
      signal: opts.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as TickerSnapshot;
  } catch {
    return null;
  }
}

export interface DataSourceTestResult {
  ok: boolean;
  latencyMs: number;
  provider: ProviderId;
  barCount?: number;
  lastPrice?: number;
  displayName?: string;
  error?: string;
}

export async function testMarketDataSource(params: {
  market: MarketType;
  provider: ProviderId;
  symbol: string;
  apiKey?: string;
  apiSecret?: string;
  feed?: 'iex' | 'sip';
  customBaseUrl?: string;
}): Promise<DataSourceTestResult> {
  const res = await fetch('/api/market/test', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  });
  return (await res.json()) as DataSourceTestResult;
}
