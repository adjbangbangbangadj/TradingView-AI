import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { aggregateTradingDayCandles } from '../aggregate';
import { normalizeSymbolForMarket } from '../catalog';
import { fetchWithRetry } from '../fetchWithRetry';
import { yahooAdapter } from './yahooAdapter';
import type { Candle, Timeframe } from '../../types';

interface FinnhubQuoteResponse {
  c?: number; // current price
  d?: number; // change
  dp?: number; // percent change
  h?: number;
  l?: number;
  o?: number;
  pc?: number; // previous close
  t?: number;
  error?: string;
}

interface FinnhubCandleResponse {
  s?: 'ok' | 'no_data';
  t?: number[];
  o?: number[];
  h?: number[];
  l?: number[];
  c?: number[];
  v?: number[];
  error?: string;
}

function finnhubResolution(tf: Timeframe): { res: string; lookbackSec: number } {
  switch (tf) {
    case '15m':
      return { res: '15', lookbackSec: 25 * 86400 };
    case '1h':
      return { res: '60', lookbackSec: 90 * 86400 };
    case '4h':
      return { res: '60', lookbackSec: 180 * 86400 };
    case '1d':
      return { res: 'D', lookbackSec: 730 * 86400 };
  }
}

/**
 * Finnhub US Stock adapter:
 * - Real-time quote via `/api/v1/quote` (available on Finnhub free tier)
 * - Real-time live trades via `wss://ws.finnhub.io?token=<key>` on the client
 * - Historical klines try `/api/v1/stock/candle` first; if Finnhub free tier returns 403,
 *   seamlessly falls back to Yahoo Finance for historical bars while preserving real-time Finnhub WS!
 */
export const finnhubAdapter: MarketAdapter = {
  capabilities: {
    providerId: 'finnhub',
    market: 'us_stock',
    supportedTimeframes: ['15m', '1h', '4h', '1d'],
    realtimeMode: 'ws',
    requiresKey: true,
  },

  async fetchKlines({ symbol, timeframe, limit, endTime, apiKey, signal }: FetchKlinesParams): Promise<Candle[]> {
    const clean = normalizeSymbolForMarket('us_stock', symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效美股代码：${symbol}`, 'finnhub', 400);
    }
    const key = apiKey?.trim();
    if (!key) {
      throw new MarketProviderError(
        'AUTH_FAILED',
        'Finnhub 需要填写免费 API Key（请点击顶部「数据源」配置）。',
        'finnhub',
        401,
      );
    }

    const { res: resolution, lookbackSec } = finnhubResolution(timeframe);
    const to = Math.floor((endTime ?? Date.now()) / 1000);
    const from = Math.max(0, to - lookbackSec);
    const qs = new URLSearchParams({
      symbol: clean,
      resolution,
      from: String(from),
      to: String(to),
    });

    const res = await fetchWithRetry(
      `https://finnhub.io/api/v1/stock/candle?${qs.toString()}`,
      { headers: { 'X-Finnhub-Token': key } },
      { attempts: 2, timeoutMs: 6000, signal },
    );

    if (res.status === 401) {
      throw new MarketProviderError('AUTH_FAILED', 'Finnhub API Key 无效，请检查后重试。', 'finnhub', 401);
    }
    if (res.status === 429) {
      throw new MarketProviderError('RATE_LIMITED', 'Finnhub 触发速率限制，请稍后重试。', 'finnhub', 429);
    }

    // Finnhub free tier restricts historical /stock/candle (403) while /quote and WS are free.
    // Validate the key via /quote, then seamlessly hydrate history from Yahoo Finance!
    if (res.status === 403) {
      const quote = await finnhubAdapter.fetchTicker({ symbol: clean, apiKey: key, signal });
      const hist = await yahooAdapter.fetchKlines({ symbol: clean, timeframe, limit, endTime, signal });
      if (hist.length > 0 && Number.isFinite(quote.lastPrice) && quote.lastPrice > 0) {
        const last = hist[hist.length - 1]!;
        last.close = quote.lastPrice;
        last.high = Math.max(last.high, quote.lastPrice);
        last.low = Math.min(last.low, quote.lastPrice);
      }
      return hist;
    }

    if (!res.ok) {
      throw new MarketProviderError('UPSTREAM_ERROR', `Finnhub 上游异常 (HTTP ${res.status})`, 'finnhub', 502);
    }

    const json = (await res.json()) as FinnhubCandleResponse;
    if (json.s !== 'ok' || !json.t?.length) {
      return yahooAdapter.fetchKlines({ symbol: clean, timeframe, limit, endTime, signal });
    }

    let candles: Candle[] = [];
    for (let i = 0; i < json.t.length; i++) {
      const t = json.t[i]!;
      const o = json.o?.[i];
      const h = json.h?.[i];
      const l = json.l?.[i];
      const c = json.c?.[i];
      const v = json.v?.[i] ?? 0;
      if ([t, o, h, l, c].every((n) => typeof n === 'number' && Number.isFinite(n))) {
        candles.push({
          timestamp: t * 1000,
          open: o!,
          high: h!,
          low: l!,
          close: c!,
          volume: typeof v === 'number' && Number.isFinite(v) ? v : 0,
        });
      }
    }
    if (timeframe === '4h') {
      candles = aggregateTradingDayCandles(candles, 4, 'America/New_York');
    }
    return candles.slice(-limit);
  },

  async fetchTicker({ symbol, apiKey, signal }): Promise<TickerSnapshot> {
    const clean = normalizeSymbolForMarket('us_stock', symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效美股代码：${symbol}`, 'finnhub', 400);
    }
    const key = apiKey?.trim();
    if (!key) {
      throw new MarketProviderError('AUTH_FAILED', 'Finnhub 需要填写免费 API Key。', 'finnhub', 401);
    }

    const res = await fetchWithRetry(
      `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(clean)}`,
      { headers: { 'X-Finnhub-Token': key } },
      { attempts: 2, timeoutMs: 6000, signal },
    );

    if (res.status === 401 || res.status === 403) {
      throw new MarketProviderError('AUTH_FAILED', 'Finnhub API Key 无效或未授权。', 'finnhub', 401);
    }
    if (res.status === 429) {
      throw new MarketProviderError('RATE_LIMITED', 'Finnhub API 触发限流，请稍后重试。', 'finnhub', 429);
    }
    if (!res.ok) {
      throw new MarketProviderError('UPSTREAM_ERROR', `Finnhub Quote 异常 (HTTP ${res.status})`, 'finnhub', 502);
    }

    const q = (await res.json()) as FinnhubQuoteResponse;
    if (!q.c || !Number.isFinite(q.c)) {
      throw new MarketProviderError('EMPTY_DATA', `Finnhub 未返回 ${clean} 实时报价`, 'finnhub', 404);
    }
    return {
      lastPrice: q.c,
      priceChangePercent: typeof q.dp === 'number' && Number.isFinite(q.dp) ? Number(q.dp.toFixed(2)) : null,
      marketState: 'open',
    };
  },
};
