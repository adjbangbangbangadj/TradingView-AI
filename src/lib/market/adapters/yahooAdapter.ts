import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { aggregateTradingDayCandles } from '../aggregate';
import { normalizeSymbolForMarket } from '../catalog';
import { fetchWithRetry } from '../fetchWithRetry';
import type { Candle, Timeframe } from '../../types';

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

interface YahooChartResponse {
  chart?: {
    error?: { code?: string; description?: string } | null;
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        previousClose?: number;
        chartPreviousClose?: number;
        shortName?: string;
        longName?: string;
        marketState?: string;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

function yahooIntervalAndRange(tf: Timeframe): { interval: string; range: string } {
  switch (tf) {
    case '15m':
      return { interval: '15m', range: '1mo' };
    case '1h':
      return { interval: '60m', range: '3mo' };
    case '4h':
      return { interval: '60m', range: '6mo' };
    case '1d':
      return { interval: '1d', range: '2y' };
  }
}

export function parseYahooChart(data: YahooChartResponse, symbol: string): {
  candles: Candle[];
  meta?: NonNullable<NonNullable<YahooChartResponse['chart']>['result']>[number]['meta'];
} {
  const err = data.chart?.error;
  if (err) {
    throw new MarketProviderError(
      'INVALID_SYMBOL',
      err.description || `Yahoo Finance 未找到标的 ${symbol}`,
      'yahoo',
      404,
    );
  }
  const result = data.chart?.result?.[0];
  if (!result) {
    throw new MarketProviderError('EMPTY_DATA', `Yahoo Finance 未返回 ${symbol} 数据`, 'yahoo', 404);
  }
  const ts = result.timestamp ?? [];
  const q = result.indicators?.quote?.[0];
  if (!q || ts.length === 0) {
    return { candles: [], meta: result.meta };
  }

  const candles: Candle[] = [];
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    const o = q.open?.[i];
    const h = q.high?.[i];
    const l = q.low?.[i];
    const c = q.close?.[i];
    const v = q.volume?.[i] ?? 0;
    if (
      typeof t === 'number' &&
      typeof o === 'number' &&
      typeof h === 'number' &&
      typeof l === 'number' &&
      typeof c === 'number' &&
      Number.isFinite(o) &&
      Number.isFinite(h) &&
      Number.isFinite(l) &&
      Number.isFinite(c)
    ) {
      candles.push({
        timestamp: t * 1000,
        open: Number(o.toFixed(4)),
        high: Number(h.toFixed(4)),
        low: Number(l.toFixed(4)),
        close: Number(c.toFixed(4)),
        volume: typeof v === 'number' && Number.isFinite(v) ? v : 0,
      });
    }
  }
  return { candles, meta: result.meta };
}

async function fetchYahooRaw(symbol: string, qs: URLSearchParams, signal?: AbortSignal): Promise<YahooChartResponse> {
  const path = `/v8/finance/chart/${encodeURIComponent(symbol)}?${qs.toString()}`;
  const res = await fetchWithRetry(
    `https://query1.finance.yahoo.com${path}`,
    { headers: YAHOO_HEADERS },
    {
      attempts: 3,
      timeoutMs: 6000,
      fallbackUrls: [`https://query2.finance.yahoo.com${path}`],
      signal,
    },
  );
  if (res.status === 429) {
    throw new MarketProviderError(
      'RATE_LIMITED',
      'Yahoo Finance 免费接口触发限流，可在数据源设置中切换为 Polygon.io BYOD Key 或稍后重试。',
      'yahoo',
      429,
    );
  }
  if (res.status === 404) {
    throw new MarketProviderError('INVALID_SYMBOL', `未找到美股代码 ${symbol}`, 'yahoo', 404);
  }
  if (!res.ok) {
    throw new MarketProviderError('UPSTREAM_ERROR', `Yahoo Finance 上游异常 (HTTP ${res.status})`, 'yahoo', 502);
  }
  return (await res.json()) as YahooChartResponse;
}

export const yahooAdapter: MarketAdapter = {
  capabilities: {
    providerId: 'yahoo',
    market: 'us_stock',
    supportedTimeframes: ['15m', '1h', '4h', '1d'],
    realtimeMode: 'poll',
  },

  async fetchKlines({ symbol, timeframe, limit, endTime, signal }: FetchKlinesParams): Promise<Candle[]> {
    const clean = normalizeSymbolForMarket('us_stock', symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效美股代码：${symbol}`, 'yahoo', 400);
    }

    const { interval, range } = yahooIntervalAndRange(timeframe);
    const qs = new URLSearchParams({ interval, includePrePost: 'false' });
    if (endTime) {
      const spanSec = timeframe === '1d' ? 365 * 86400 : timeframe === '15m' ? 20 * 86400 : 90 * 86400;
      const p2 = Math.floor(endTime / 1000);
      qs.set('period1', String(Math.max(0, p2 - spanSec)));
      qs.set('period2', String(p2));
    } else {
      qs.set('range', range);
    }

    const raw = await fetchYahooRaw(clean, qs, signal);
    let { candles } = parseYahooChart(raw, clean);

    if (timeframe === '4h') {
      candles = aggregateTradingDayCandles(candles, 4, 'America/New_York');
    }
    if (endTime) {
      candles = candles.filter((c) => c.timestamp <= endTime);
    }
    if (candles.length === 0) {
      throw new MarketProviderError('EMPTY_DATA', `未获取到 ${clean} 的历史 K 线数据`, 'yahoo', 404);
    }
    return candles.slice(-limit);
  },

  async fetchTicker({ symbol, signal }): Promise<TickerSnapshot> {
    const clean = normalizeSymbolForMarket('us_stock', symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效美股代码：${symbol}`, 'yahoo', 400);
    }
    const raw = await fetchYahooRaw(clean, new URLSearchParams({ interval: '1d', range: '5d' }), signal);
    const { candles, meta } = parseYahooChart(raw, clean);
    const lastPrice = meta?.regularMarketPrice ?? candles.at(-1)?.close ?? Number.NaN;
    const prevClose = meta?.previousClose ?? meta?.chartPreviousClose ?? candles.at(-2)?.close;
    const pct =
      Number.isFinite(lastPrice) && typeof prevClose === 'number' && prevClose > 0
        ? ((lastPrice - prevClose) / prevClose) * 100
        : null;
    const rawState = (meta?.marketState ?? '').toUpperCase();
    const marketState =
      rawState === 'REGULAR'
        ? 'open'
        : rawState === 'PRE' || rawState === 'POST'
          ? 'extended'
          : rawState
            ? 'closed'
            : 'unknown';
    return {
      lastPrice,
      priceChangePercent: pct !== null ? Number(pct.toFixed(2)) : null,
      displayName: meta?.shortName ?? meta?.longName,
      marketState,
    };
  },
};
