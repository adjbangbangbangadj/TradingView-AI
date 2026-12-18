import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { normalizeSymbolForMarket } from '../catalog';
import { fetchWithRetry } from '../fetchWithRetry';
import { TIMEFRAMES, type Candle, type Timeframe } from '../../types';

interface PolygonAggsResponse {
  status?: string;
  error?: string;
  results?: Array<{ t: number; o: number; h: number; l: number; c: number; v?: number }>;
}

function polygonSpec(tf: Timeframe): { mult: number; span: string; lookbackDays: number } {
  switch (tf) {
    case '1m':
      return { mult: 1, span: 'minute', lookbackDays: 7 };
    case '2m':
      return { mult: 2, span: 'minute', lookbackDays: 10 };
    case '3m':
      return { mult: 3, span: 'minute', lookbackDays: 14 };
    case '5m':
      return { mult: 5, span: 'minute', lookbackDays: 21 };
    case '15m':
      return { mult: 15, span: 'minute', lookbackDays: 30 };
    case '30m':
      return { mult: 30, span: 'minute', lookbackDays: 60 };
    case '1h':
      return { mult: 1, span: 'hour', lookbackDays: 90 };
    case '4h':
      return { mult: 4, span: 'hour', lookbackDays: 240 };
    case '1d':
      return { mult: 1, span: 'day', lookbackDays: 730 };
  }
}

export const polygonAdapter: MarketAdapter = {
  capabilities: {
    providerId: 'polygon',
    market: 'us_stock',
    supportedTimeframes: TIMEFRAMES,
    realtimeMode: 'poll',
    requiresKey: true,
  },

  async fetchKlines({ symbol, timeframe, limit, endTime, apiKey, signal }: FetchKlinesParams): Promise<Candle[]> {
    const clean = normalizeSymbolForMarket('us_stock', symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效美股代码：${symbol}`, 'polygon', 400);
    }
    const key = apiKey?.trim();
    if (!key) {
      throw new MarketProviderError(
        'AUTH_FAILED',
        'Polygon.io 需要配置 BYOD API Key（请点击顶部「数据源」图标填入）。',
        'polygon',
        401,
      );
    }

    const { mult, span, lookbackDays } = polygonSpec(timeframe);
    const toMs = endTime ?? Date.now();
    const fromMs = toMs - lookbackDays * 86_400_000;
    const url =
      `https://api.polygon.io/v2/aggs/ticker/${encodeURIComponent(clean)}/range/${mult}/${span}/${fromMs}/${toMs}` +
      `?adjusted=true&sort=asc&limit=${Math.min(5000, Math.max(limit, 500))}`;

    const res = await fetchWithRetry(
      url,
      { headers: { Authorization: `Bearer ${key}` } },
      { attempts: 2, timeoutMs: 8000, signal, useProxy: true },
    );

    if (res.status === 401 || res.status === 403) {
      throw new MarketProviderError('AUTH_FAILED', 'Polygon.io API Key 无效或权限不足。', 'polygon', 401);
    }
    if (res.status === 429) {
      throw new MarketProviderError('RATE_LIMITED', 'Polygon.io API 触发速率限制，请稍后再试。', 'polygon', 429);
    }
    if (!res.ok) {
      throw new MarketProviderError('UPSTREAM_ERROR', `Polygon.io 上游异常 (HTTP ${res.status})`, 'polygon', 502);
    }

    const json = (await res.json()) as PolygonAggsResponse;
    const rows = json.results ?? [];
    if (rows.length === 0) {
      throw new MarketProviderError('EMPTY_DATA', `Polygon.io 未返回 ${clean} 的 K 线数据`, 'polygon', 404);
    }

    return rows
      .filter((r) => [r.t, r.o, r.h, r.l, r.c].every(Number.isFinite))
      .map((r) => ({
        timestamp: r.t,
        open: r.o,
        high: r.h,
        low: r.l,
        close: r.c,
        volume: typeof r.v === 'number' && Number.isFinite(r.v) ? r.v : 0,
      }))
      .slice(-limit);
  },

  async fetchTicker({ symbol, apiKey, signal }): Promise<TickerSnapshot> {
    const candles = await polygonAdapter.fetchKlines({
      symbol,
      timeframe: '1d',
      limit: 5,
      apiKey,
      signal,
    });
    const last = candles.at(-1)!;
    const prev = candles.at(-2);
    const pct = prev && prev.close > 0 ? ((last.close - prev.close) / prev.close) * 100 : null;
    return {
      lastPrice: last.close,
      priceChangePercent: pct !== null ? Number(pct.toFixed(2)) : null,
      marketState: 'unknown',
    };
  },
};
