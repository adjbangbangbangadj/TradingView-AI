import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { resampleFixedMinutes } from '../aggregate';
import { normalizeSymbolForMarket, toOkxInstId } from '../catalog';
import { fetchWithRetry } from '../fetchWithRetry';
import { TIMEFRAMES, type Candle, type Timeframe } from '../../types';

function okxRestBar(tf: Timeframe): string {
  switch (tf) {
    case '1m':
    case '2m':
      return '1m';
    case '3m':
      return '3m';
    case '5m':
      return '5m';
    case '15m':
      return '15m';
    case '30m':
      return '30m';
    case '1h':
      return '1H';
    case '4h':
      return '4H';
    case '1d':
      return '1Dutc';
  }
}

interface OkxResponse {
  code?: string;
  msg?: string;
  data?: unknown[];
}

export const okxAdapter: MarketAdapter = {
  capabilities: {
    providerId: 'okx',
    market: 'crypto',
    supportedTimeframes: TIMEFRAMES,
    realtimeMode: 'ws',
  },

  async fetchKlines(params: FetchKlinesParams): Promise<Candle[]> {
    const clean = normalizeSymbolForMarket('crypto', params.symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效加密货币交易对：${params.symbol}`, 'okx', 400);
    }
    const instId = toOkxInstId(clean);
    const upstreamLimit = params.timeframe === '2m' ? Math.min(300, params.limit * 2 + 4) : Math.min(300, params.limit);
    const qs = new URLSearchParams({
      instId,
      bar: okxRestBar(params.timeframe),
      limit: String(upstreamLimit),
    });
    if (params.endTime) qs.set('after', String(params.endTime));

    try {
      const res = await fetchWithRetry(
        `https://www.okx.com/api/v5/market/candles?${qs.toString()}`,
        { headers: { Accept: 'application/json' } },
        { attempts: 2, timeoutMs: 5000, signal: params.signal },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as OkxResponse;
      if (json.code !== '0' || !Array.isArray(json.data) || json.data.length === 0) {
        throw new Error(json.msg || 'Empty OKX candles');
      }
      const candles: Candle[] = [];
      for (const row of json.data) {
        if (!Array.isArray(row) || row.length < 6) continue;
        const c: Candle = {
          timestamp: Number(row[0]),
          open: Number(row[1]),
          high: Number(row[2]),
          low: Number(row[3]),
          close: Number(row[4]),
          volume: Number(row[5]),
        };
        if (Object.values(c).every(Number.isFinite)) candles.push(c);
      }
      candles.sort((a, b) => a.timestamp - b.timestamp);
      const finalCandles =
        params.timeframe === '2m' ? resampleFixedMinutes(candles, 2, 'utc').slice(-params.limit) : candles;
      if (finalCandles.length > 0) return finalCandles;
    } catch (err) {
      if (params.signal?.aborted) throw err;
      throw new MarketProviderError('UPSTREAM_ERROR', 'OKX 行情暂不可用，请重试或手动切换交易所', 'okx');
    }
    throw new MarketProviderError('EMPTY_DATA', 'OKX 未返回有效 K 线', 'okx');
  },

  async fetchTicker(params): Promise<TickerSnapshot> {
    const clean = normalizeSymbolForMarket('crypto', params.symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效加密货币交易对：${params.symbol}`, 'okx', 400);
    }
    const instId = toOkxInstId(clean);
    try {
      const res = await fetchWithRetry(
        `https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(instId)}`,
        { headers: { Accept: 'application/json' } },
        { attempts: 2, timeoutMs: 5000, signal: params.signal },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as OkxResponse;
      const item = Array.isArray(json.data) ? (json.data[0] as Record<string, string> | undefined) : undefined;
      if (!item) throw new Error('Empty OKX ticker');
      const last = Number(item.last);
      const open24h = Number(item.open24h);
      const pct = Number.isFinite(last) && Number.isFinite(open24h) && open24h > 0
        ? Number((((last - open24h) / open24h) * 100).toFixed(2))
        : null;
      return { lastPrice: last, priceChangePercent: pct, marketState: 'open' };
    } catch {
      throw new MarketProviderError('UPSTREAM_ERROR', 'OKX 报价暂不可用', 'okx');
    }
  },
};
