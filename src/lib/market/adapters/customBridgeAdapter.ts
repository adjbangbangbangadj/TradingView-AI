import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { normalizeSymbolForMarket } from '../catalog';
import type { Candle } from '../../types';

interface RawBridgeBar {
  timestamp?: number | string;
  time?: number | string;
  t?: number | string;
  open?: number | string;
  o?: number | string;
  high?: number | string;
  h?: number | string;
  low?: number | string;
  l?: number | string;
  close?: number | string;
  c?: number | string;
  volume?: number | string;
  v?: number | string;
}

interface BridgeObjectPayload {
  candles?: RawBridgeBar[];
  data?: RawBridgeBar[];
  displayName?: string;
  priceChangePercent?: number;
}

export function normalizeBridgeCandles(raw: unknown): {
  candles: Candle[];
  displayName?: string;
  priceChangePercent?: number | null;
} {
  let rows: RawBridgeBar[] = [];
  let displayName: string | undefined;
  let priceChangePercent: number | null = null;

  if (Array.isArray(raw)) {
    rows = raw as RawBridgeBar[];
  } else if (raw && typeof raw === 'object') {
    const obj = raw as BridgeObjectPayload;
    rows = Array.isArray(obj.candles) ? obj.candles : Array.isArray(obj.data) ? obj.data : [];
    displayName = typeof obj.displayName === 'string' ? obj.displayName : undefined;
    priceChangePercent = typeof obj.priceChangePercent === 'number' ? obj.priceChangePercent : null;
  }

  const candles: Candle[] = [];
  for (const r of rows) {
    const rawT = r.timestamp ?? r.time ?? r.t;
    let timestamp = typeof rawT === 'string' && !/^\d+$/.test(rawT) ? Date.parse(rawT) : Number(rawT);
    if (Number.isFinite(timestamp) && timestamp > 0 && timestamp < 10_000_000_000) {
      timestamp *= 1000; // normalize seconds -> ms
    }
    const open = Number(r.open ?? r.o);
    const high = Number(r.high ?? r.h);
    const low = Number(r.low ?? r.l);
    const close = Number(r.close ?? r.c);
    const volume = Number(r.volume ?? r.v ?? 0);
    if ([timestamp, open, high, low, close, volume].every(Number.isFinite)) {
      candles.push({ timestamp, open, high, low, close, volume });
    }
  }
  candles.sort((a, b) => a.timestamp - b.timestamp);
  return { candles, displayName, priceChangePercent };
}

function validateBridgeUrl(rawUrl?: string): URL {
  const s = rawUrl?.trim();
  if (!s) {
    throw new MarketProviderError(
      'INVALID_CONFIG',
      '请先在「数据源设置」中填写本地自定义 HTTP 桥接地址（如 http://127.0.0.1:8000/klines）。',
      'custom_http',
      400,
    );
  }
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    throw new MarketProviderError('INVALID_CONFIG', `自定义数据源 URL 格式无效：${s}`, 'custom_http', 400);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new MarketProviderError('INVALID_CONFIG', '自定义数据源仅支持 http:// 或 https:// 协议。', 'custom_http', 400);
  }
  return url;
}

export const customBridgeAdapter: MarketAdapter = {
  capabilities: {
    providerId: 'custom_http',
    market: 'cn_a_share',
    supportedTimeframes: ['15m', '1h', '1d'],
    realtimeMode: 'poll',
  },

  async fetchKlines({ symbol, timeframe, limit, endTime, apiKey, customBaseUrl, signal }: FetchKlinesParams): Promise<Candle[]> {
    if (timeframe === '4h') {
      throw new MarketProviderError(
        'UNSUPPORTED_TIMEFRAME',
        'A 股每个交易日仅 4 小时，不支持 4h 周期，请使用 15m、1h 或 1d。',
        'custom_http',
        400,
      );
    }
    const clean = normalizeSymbolForMarket('cn_a_share', symbol) ?? symbol.trim().toUpperCase();
    const url = validateBridgeUrl(customBaseUrl);
    url.searchParams.set('symbol', clean);
    url.searchParams.set('interval', timeframe);
    url.searchParams.set('limit', String(limit));
    url.searchParams.set('market', 'cn_a_share');
    if (endTime) url.searchParams.set('endTime', String(endTime));

    const headers: Record<string, string> = { Accept: 'application/json' };
    const key = apiKey?.trim();
    if (key) headers.Authorization = `Bearer ${key}`;

    let res: Response;
    try {
      res = await fetch(url.toString(), {
        headers,
        cache: 'no-store',
        signal: signal ?? AbortSignal.timeout(10_000),
      });
    } catch (e) {
      throw new MarketProviderError(
        'UPSTREAM_ERROR',
        `无法连接自定义数据源 (${url.origin})：${(e as Error).message}`,
        'custom_http',
        502,
      );
    }

    if (res.status === 401 || res.status === 403) {
      throw new MarketProviderError('AUTH_FAILED', '自定义数据源鉴权失败，请检查 Token / Key。', 'custom_http', 401);
    }
    if (!res.ok) {
      throw new MarketProviderError('UPSTREAM_ERROR', `自定义数据源返回错误 (HTTP ${res.status})`, 'custom_http', 502);
    }

    const { candles } = normalizeBridgeCandles(await res.json());
    if (candles.length === 0) {
      throw new MarketProviderError('EMPTY_DATA', `自定义数据源未返回 ${clean} 的有效 K 线数据。`, 'custom_http', 404);
    }
    return candles.slice(-limit);
  },

  async fetchTicker({ symbol, apiKey, customBaseUrl, signal }): Promise<TickerSnapshot> {
    const clean = normalizeSymbolForMarket('cn_a_share', symbol) ?? symbol.trim().toUpperCase();
    const url = validateBridgeUrl(customBaseUrl);
    url.searchParams.set('symbol', clean);
    url.searchParams.set('interval', '1d');
    url.searchParams.set('limit', '5');
    url.searchParams.set('market', 'cn_a_share');

    const headers: Record<string, string> = { Accept: 'application/json' };
    const key = apiKey?.trim();
    if (key) headers.Authorization = `Bearer ${key}`;

    const res = await fetch(url.toString(), {
      headers,
      cache: 'no-store',
      signal: signal ?? AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new MarketProviderError('UPSTREAM_ERROR', `自定义数据源异常 (HTTP ${res.status})`, 'custom_http', 502);
    }
    const { candles, displayName, priceChangePercent } = normalizeBridgeCandles(await res.json());
    const last = candles.at(-1);
    const prev = candles.at(-2);
    if (!last) {
      throw new MarketProviderError('EMPTY_DATA', `自定义数据源未返回 ${clean} 快照`, 'custom_http', 404);
    }
    const computedPct = prev && prev.close > 0 ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(2)) : null;
    return {
      lastPrice: last.close,
      priceChangePercent: priceChangePercent ?? computedPct,
      displayName,
      marketState: 'unknown',
    };
  },
};
