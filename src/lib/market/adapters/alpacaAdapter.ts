import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { normalizeSymbolForMarket } from '../catalog';
import { fetchWithRetry } from '../fetchWithRetry';
import { getMarketSession } from '../stream/sessions';
import { TIMEFRAMES, type Candle, type Timeframe } from '../../types';

interface AlpacaBar {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

interface AlpacaBarsResponse {
  bars?: AlpacaBar[];
  message?: string;
}

interface AlpacaSnapshotResponse {
  latestTrade?: { p?: number; t?: string };
  dailyBar?: { c?: number };
  prevDailyBar?: { c?: number };
}

export function alpacaTimeframe(tf: Timeframe): { apiTf: string; lookbackDays: number } {
  switch (tf) {
    case '1m':
      return { apiTf: '1Min', lookbackDays: 7 };
    case '2m':
      return { apiTf: '2Min', lookbackDays: 10 };
    case '3m':
      return { apiTf: '3Min', lookbackDays: 14 };
    case '5m':
      return { apiTf: '5Min', lookbackDays: 21 };
    case '15m':
      return { apiTf: '15Min', lookbackDays: 30 };
    case '30m':
      return { apiTf: '30Min', lookbackDays: 60 };
    case '1h':
      return { apiTf: '1Hour', lookbackDays: 90 };
    case '4h':
      return { apiTf: '4Hour', lookbackDays: 240 };
    case '1d':
      return { apiTf: '1Day', lookbackDays: 730 };
  }
}

export function normalizeAlpacaFeed(feed?: string): 'iex' | 'sip' {
  return feed?.trim().toLowerCase() === 'sip' ? 'sip' : 'iex';
}

function requireAlpacaCreds(apiKey?: string, apiSecret?: string): { key: string; secret: string } {
  const key = apiKey?.trim();
  const secret = apiSecret?.trim();
  if (!key || !secret) {
    throw new MarketProviderError(
      'AUTH_FAILED',
      'Alpaca Markets 需要同时配置 API Key ID 与 API Secret Key（免费 Basic 账号即可开通 IEX 实时行情）。',
      'alpaca',
      401,
    );
  }
  return { key, secret };
}

export const alpacaAdapter: MarketAdapter = {
  capabilities: {
    providerId: 'alpaca',
    market: 'us_stock',
    supportedTimeframes: TIMEFRAMES,
    realtimeMode: 'ws',
    requiresKey: true,
  },

  async fetchKlines({
    symbol,
    timeframe,
    limit,
    endTime,
    apiKey,
    apiSecret,
    feed,
    customBaseUrl,
    signal,
  }: FetchKlinesParams): Promise<Candle[]> {
    const clean = normalizeSymbolForMarket('us_stock', symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效美股代码：${symbol}`, 'alpaca', 400);
    }
    const { key, secret } = requireAlpacaCreds(apiKey, apiSecret);
    const activeFeed = normalizeAlpacaFeed(feed);
    const { apiTf, lookbackDays } = alpacaTimeframe(timeframe);
    const endMs = endTime ?? Date.now();
    const startMs = endMs - lookbackDays * 86_400_000;

    const qs = new URLSearchParams({
      timeframe: apiTf,
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      limit: String(Math.min(1000, Math.max(limit, 50))),
      adjustment: 'split',
      feed: activeFeed,
      sort: 'asc',
    });

    const base = (customBaseUrl?.trim() || 'https://data.alpaca.markets').replace(/\/+$/, '');
    const res = await fetchWithRetry(
      `${base}/v2/stocks/${encodeURIComponent(clean)}/bars?${qs.toString()}`,
      {
        headers: {
          'APCA-API-KEY-ID': key,
          'APCA-API-SECRET-KEY': secret,
        },
      },
      { attempts: 2, timeoutMs: 7000, signal, useProxy: true },
    );

    if (res.status === 401 || res.status === 403) {
      const hint =
        activeFeed === 'sip'
          ? 'Alpaca Key/Secret 无效，或免费 Basic 账号无权访问 SIP Feed（请切回 iex）。'
          : 'Alpaca API Key ID 或 Secret Key 无效。';
      throw new MarketProviderError('AUTH_FAILED', hint, 'alpaca', 401);
    }
    if (res.status === 429) {
      throw new MarketProviderError('RATE_LIMITED', 'Alpaca API 触发限流，请稍后再试。', 'alpaca', 429);
    }
    if (!res.ok) {
      throw new MarketProviderError('UPSTREAM_ERROR', `Alpaca 上游异常 (HTTP ${res.status})`, 'alpaca', 502);
    }

    const json = (await res.json()) as AlpacaBarsResponse;
    const rows = json.bars ?? [];
    if (rows.length === 0) {
      throw new MarketProviderError('EMPTY_DATA', `Alpaca (${activeFeed.toUpperCase()}) 未返回 ${clean} 的历史 K 线`, 'alpaca', 404);
    }

    return rows
      .map((b) => ({
        timestamp: Date.parse(b.t),
        open: b.o,
        high: b.h,
        low: b.l,
        close: b.c,
        volume: b.v,
      }))
      .filter((c) => [c.timestamp, c.open, c.high, c.low, c.close].every(Number.isFinite))
      .slice(-limit);
  },

  async fetchTicker({ symbol, apiKey, apiSecret, feed, customBaseUrl, signal }): Promise<TickerSnapshot> {
    const clean = normalizeSymbolForMarket('us_stock', symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效美股代码：${symbol}`, 'alpaca', 400);
    }
    const { key, secret } = requireAlpacaCreds(apiKey, apiSecret);
    const activeFeed = normalizeAlpacaFeed(feed);
    const base = (customBaseUrl?.trim() || 'https://data.alpaca.markets').replace(/\/+$/, '');

    const res = await fetchWithRetry(
      `${base}/v2/stocks/${encodeURIComponent(clean)}/snapshot?feed=${activeFeed}`,
      {
        headers: {
          'APCA-API-KEY-ID': key,
          'APCA-API-SECRET-KEY': secret,
        },
      },
      { attempts: 2, timeoutMs: 6000, signal, useProxy: true },
    );

    if (res.status === 401 || res.status === 403) {
      const hint =
        activeFeed === 'sip'
          ? 'Alpaca 凭证无效或免费账号不支持 SIP Feed（请切回 iex）。'
          : 'Alpaca API Key ID 或 Secret Key 无效。';
      throw new MarketProviderError('AUTH_FAILED', hint, 'alpaca', 401);
    }
    if (!res.ok) {
      throw new MarketProviderError('UPSTREAM_ERROR', `Alpaca Snapshot 异常 (HTTP ${res.status})`, 'alpaca', 502);
    }

    const j = (await res.json()) as AlpacaSnapshotResponse;
    const lastPrice = j.latestTrade?.p ?? j.dailyBar?.c ?? Number.NaN;
    const prev = j.prevDailyBar?.c;
    const pct =
      Number.isFinite(lastPrice) && typeof prev === 'number' && prev > 0
        ? Number((((lastPrice - prev) / prev) * 100).toFixed(2))
        : null;
    const session = getMarketSession('us_stock');
    return {
      lastPrice,
      priceChangePercent: pct,
      marketState: session === 'open' ? 'open' : session === 'extended' ? 'extended' : 'closed',
    };
  },
};
