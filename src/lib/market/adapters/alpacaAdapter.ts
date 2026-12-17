import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { normalizeSymbolForMarket } from '../catalog';
import { fetchWithRetry } from '../fetchWithRetry';
import type { Candle, Timeframe } from '../../types';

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

function alpacaTimeframe(tf: Timeframe): { apiTf: string; lookbackDays: number } {
  switch (tf) {
    case '15m':
      return { apiTf: '15Min', lookbackDays: 30 };
    case '1h':
      return { apiTf: '1Hour', lookbackDays: 90 };
    case '4h':
      return { apiTf: '4Hour', lookbackDays: 240 };
    case '1d':
      return { apiTf: '1Day', lookbackDays: 730 };
  }
}

function requireAlpacaCreds(apiKey?: string, apiSecret?: string): { key: string; secret: string } {
  const key = apiKey?.trim();
  const secret = apiSecret?.trim();
  if (!key || !secret) {
    throw new MarketProviderError(
      'AUTH_FAILED',
      'Alpaca IEX 需要同时配置 API Key ID 与 Secret Key（免费账号即可开通）。',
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
    supportedTimeframes: ['15m', '1h', '4h', '1d'],
    realtimeMode: 'ws',
    requiresKey: true,
  },

  async fetchKlines({ symbol, timeframe, limit, endTime, apiKey, apiSecret, signal }: FetchKlinesParams): Promise<Candle[]> {
    const clean = normalizeSymbolForMarket('us_stock', symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效美股代码：${symbol}`, 'alpaca', 400);
    }
    const { key, secret } = requireAlpacaCreds(apiKey, apiSecret);
    const { apiTf, lookbackDays } = alpacaTimeframe(timeframe);
    const endMs = endTime ?? Date.now();
    const startMs = endMs - lookbackDays * 86_400_000;

    const qs = new URLSearchParams({
      timeframe: apiTf,
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      limit: String(Math.min(1000, Math.max(limit, 50))),
      adjustment: 'split',
      feed: 'iex',
      sort: 'asc',
    });

    const res = await fetchWithRetry(
      `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(clean)}/bars?${qs.toString()}`,
      {
        headers: {
          'APCA-API-KEY-ID': key,
          'APCA-API-SECRET-KEY': secret,
        },
      },
      { attempts: 2, timeoutMs: 7000, signal },
    );

    if (res.status === 401 || res.status === 403) {
      throw new MarketProviderError('AUTH_FAILED', 'Alpaca API Key / Secret 无效或权限不足。', 'alpaca', 401);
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
      throw new MarketProviderError('EMPTY_DATA', `Alpaca IEX 未返回 ${clean} 的历史 K 线`, 'alpaca', 404);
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

  async fetchTicker({ symbol, apiKey, apiSecret, signal }): Promise<TickerSnapshot> {
    const clean = normalizeSymbolForMarket('us_stock', symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效美股代码：${symbol}`, 'alpaca', 400);
    }
    const { key, secret } = requireAlpacaCreds(apiKey, apiSecret);

    const res = await fetchWithRetry(
      `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(clean)}/snapshot?feed=iex`,
      {
        headers: {
          'APCA-API-KEY-ID': key,
          'APCA-API-SECRET-KEY': secret,
        },
      },
      { attempts: 2, timeoutMs: 6000, signal },
    );

    if (res.status === 401 || res.status === 403) {
      throw new MarketProviderError('AUTH_FAILED', 'Alpaca API Key / Secret 无效。', 'alpaca', 401);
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
    return {
      lastPrice,
      priceChangePercent: pct,
      marketState: 'open',
    };
  },
};
