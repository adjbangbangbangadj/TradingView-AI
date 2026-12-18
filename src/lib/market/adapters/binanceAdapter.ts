import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { resampleFixedMinutes } from '../aggregate';
import { parseKlines } from '../binanceRest';
import { normalizeSymbolForMarket } from '../catalog';
import { fetchWithRetry } from '../fetchWithRetry';
import { TIMEFRAMES, type Candle } from '../../types';

const DEFAULT_BINANCE_MIRRORS = [
  'https://data-api.binance.vision',
  'https://api.binance.com',
  'https://api1.binance.com',
] as const;

function getBinanceHosts(): { primary: string; fallbacks: string[] } {
  const custom = process.env.BINANCE_REST_BASE?.trim();
  if (custom) {
    return { primary: custom.replace(/\/+$/, ''), fallbacks: [] };
  }
  return { primary: DEFAULT_BINANCE_MIRRORS[0], fallbacks: [...DEFAULT_BINANCE_MIRRORS.slice(1)] };
}

export const binanceAdapter: MarketAdapter = {
  capabilities: {
    providerId: 'binance',
    market: 'crypto',
    supportedTimeframes: TIMEFRAMES,
    realtimeMode: 'ws',
  },

  async fetchKlines({ symbol, timeframe, limit, endTime, signal }: FetchKlinesParams): Promise<Candle[]> {
    const clean = normalizeSymbolForMarket('crypto', symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效加密货币交易对：${symbol}`, 'binance', 400);
    }
    const upstreamInterval = timeframe === '2m' ? '1m' : timeframe;
    const upstreamLimit = timeframe === '2m' ? Math.min(1000, limit * 2 + 4) : Math.min(1000, limit);
    const qs = new URLSearchParams({ symbol: clean, interval: upstreamInterval, limit: String(upstreamLimit) });
    if (endTime) qs.set('endTime', String(endTime));

    const { primary, fallbacks } = getBinanceHosts();
    const path = `/api/v3/klines?${qs.toString()}`;
    const res = await fetchWithRetry(`${primary}${path}`, {}, {
      attempts: 3,
      timeoutMs: 5000,
      fallbackUrls: fallbacks.map((h) => `${h}${path}`),
      signal,
    });
    if (res.status === 400) {
      throw new MarketProviderError('INVALID_SYMBOL', `Binance 未找到交易对 ${clean}`, 'binance', 400);
    }
    if (res.status === 429) {
      throw new MarketProviderError('RATE_LIMITED', 'Binance 接口触发限流，请稍后重试。', 'binance', 429);
    }
    if (!res.ok) {
      throw new MarketProviderError('UPSTREAM_ERROR', `Binance 上游异常 (HTTP ${res.status})`, 'binance', 502);
    }
    let candles = parseKlines(await res.json());
    if (timeframe === '2m') {
      candles = resampleFixedMinutes(candles, 2, 'utc').slice(-limit);
    }
    if (candles.length === 0) {
      throw new MarketProviderError('EMPTY_DATA', `未获取到 ${clean} 的 K 线数据`, 'binance', 404);
    }
    return candles;
  },

  async fetchTicker({ symbol, signal }): Promise<TickerSnapshot> {
    const clean = normalizeSymbolForMarket('crypto', symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效加密货币交易对：${symbol}`, 'binance', 400);
    }
    const { primary, fallbacks } = getBinanceHosts();
    const path = `/api/v3/ticker/24hr?symbol=${clean}`;
    const res = await fetchWithRetry(`${primary}${path}`, {}, {
      attempts: 3,
      timeoutMs: 5000,
      fallbackUrls: fallbacks.map((h) => `${h}${path}`),
      signal,
    });
    if (!res.ok) {
      throw new MarketProviderError('UPSTREAM_ERROR', `Binance Ticker 异常 (HTTP ${res.status})`, 'binance', 502);
    }
    const j = (await res.json()) as { priceChangePercent?: string; lastPrice?: string };
    return {
      lastPrice: Number(j.lastPrice),
      priceChangePercent: Number.isFinite(Number(j.priceChangePercent)) ? Number(j.priceChangePercent) : null,
      marketState: 'open',
    };
  },
};
