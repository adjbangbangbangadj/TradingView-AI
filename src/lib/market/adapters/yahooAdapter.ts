import {
  MarketProviderError,
  type FetchKlinesParams,
  type MarketAdapter,
  type TickerSnapshot,
} from '../adapter';
import { aggregateTradingDayCandles, resampleFixedMinutes } from '../aggregate';
import { normalizeSymbolForMarket } from '../catalog';
import { fetchWithRetry } from '../fetchWithRetry';
import { getLocalClock, getMarketSession } from '../stream/sessions';
import { TIMEFRAMES, type Candle, type Timeframe } from '../../types';

const US_TZ = 'America/New_York';

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

const SINA_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Referer: 'https://finance.sina.com.cn/',
};

const QQ_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Referer: 'https://gu.qq.com/',
};

/**
 * When Yahoo returns HTTP 403 (geo-blocked in Mainland China without an overseas proxy),
 * cache a 10-minute cooldown so subsequent chart/MTF switches go straight to the fast
 * domestic mirror instead of waiting on a guaranteed 403 each time.
 * (Disabled under Vitest so unit test mocks stay isolated.)
 */
let yahooBlockedUntilMs = 0;

export function resetYahooCooldownForTests(): void {
  yahooBlockedUntilMs = 0;
}

function isYahooInCooldown(): boolean {
  if (process.env.VITEST) return false;
  return Date.now() < yahooBlockedUntilMs;
}

function markYahooBlocked(): void {
  if (!process.env.VITEST) {
    yahooBlockedUntilMs = Date.now() + 10 * 60_000;
  }
}

/**
 * DST-aware conversion of America/New_York local wall time into UTC milliseconds.
 */
function nyLocalToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): number {
  const guess = Date.UTC(year, month - 1, day, hour + 5, minute);
  const actual = getLocalClock(guess, US_TZ);
  const diffMins = (actual.hour - hour) * 60 + (actual.minute - minute);
  return guess - diffMins * 60_000;
}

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

interface SinaUsKlineRow {
  d?: string;
  o?: string | number;
  h?: string | number;
  l?: string | number;
  c?: string | number;
  v?: string | number;
}

function yahooIntervalAndRange(tf: Timeframe): { interval: string; range: string } {
  switch (tf) {
    case '1m':
      return { interval: '1m', range: '5d' };
    case '2m':
      return { interval: '2m', range: '5d' };
    case '3m':
      return { interval: '1m', range: '5d' };
    case '5m':
      return { interval: '5m', range: '1mo' };
    case '15m':
      return { interval: '15m', range: '1mo' };
    case '30m':
      return { interval: '30m', range: '1mo' };
    case '1h':
      return { interval: '60m', range: '3mo' };
    case '4h':
      return { interval: '60m', range: '6mo' };
    case '1d':
      return { interval: '1d', range: '2y' };
  }
}

export function parseYahooChart(
  data: YahooChartResponse,
  symbol: string,
): {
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

/**
 * Parse Sina US stock JSONP payload (`var _x=([...]);`) and normalize timestamps to
 * America/New_York bar OPEN time in UTC ms (matching Yahoo Finance & LiveCandleAggregator):
 * - 1d (`YYYY-MM-DD`): 09:30 NY open
 * - 15m (`YYYY-MM-DD HH:mm:ss` NY bar close): minus 15m -> NY bar open
 * - 60m (`YYYY-MM-DD HH:mm:ss` NY bar close): `16:00` -> `15:30` NY open; `10:30..15:30` -> minus 60m -> `09:30..14:30` NY open
 */
export function parseSinaUsKlines(rawText: string, mode: '15m' | '60m' | '1d'): Candle[] {
  const startIdx = rawText.indexOf('([');
  const endIdx = rawText.lastIndexOf('])');
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx + 1) {
    return [];
  }
  let rows: SinaUsKlineRow[];
  try {
    rows = JSON.parse(rawText.slice(startIdx + 1, endIdx + 1)) as SinaUsKlineRow[];
  } catch {
    return [];
  }
  if (!Array.isArray(rows) || rows.length === 0) return [];

  // Daily endpoint returns full listing history since IPO; keep latest 800 rows before DST math
  const slice = mode === '1d' && rows.length > 800 ? rows.slice(-800) : rows;
  const out: Candle[] = [];

  for (const r of slice) {
    if (!r || typeof r.d !== 'string') continue;
    const open = Number(r.o);
    const high = Number(r.h);
    const low = Number(r.l);
    const close = Number(r.c);
    const volume = Number(r.v ?? 0);
    if (![open, high, low, close].every(Number.isFinite)) continue;

    let timestamp = Number.NaN;
    if (mode === '1d') {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(r.d.trim());
      if (m) {
        timestamp = nyLocalToUtcMs(Number(m[1]), Number(m[2]), Number(m[3]), 9, 30);
      }
    } else {
      const m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::\d{2})?$/.exec(r.d.trim());
      if (m) {
        const y = Number(m[1]);
        const mo = Number(m[2]);
        const d = Number(m[3]);
        const hh = Number(m[4]);
        const mm = Number(m[5]);
        const closeUtc = nyLocalToUtcMs(y, mo, d, hh, mm);
        if (mode === '15m') {
          timestamp = closeUtc - 15 * 60_000;
        } else if (hh === 16 && mm === 0) {
          // Final US regular-session bar (15:30–16:00 NY) closes at 16:00
          timestamp = closeUtc - 30 * 60_000;
        } else {
          timestamp = closeUtc - 60 * 60_000;
        }
      }
    }

    if (Number.isFinite(timestamp)) {
      out.push({
        timestamp,
        open: Number(open.toFixed(4)),
        high: Number(high.toFixed(4)),
        low: Number(low.toFixed(4)),
        close: Number(close.toFixed(4)),
        volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
      });
    }
  }
  return out;
}

async function fetchSinaUsKlines(
  cleanSymbol: string,
  timeframe: Timeframe,
  limit: number,
  endTime?: number,
  signal?: AbortSignal,
): Promise<Candle[]> {
  const sinaSym = cleanSymbol.toLowerCase().replace('-', '.');
  const mode: '15m' | '60m' | '1d' =
    timeframe === '1d' ? '1d' : timeframe === '15m' ? '15m' : '60m';
  const endpoint =
    mode === '1d'
      ? `https://stock.finance.sina.com.cn/usstock/api/jsonp_v2.php/var%20_x=/US_MinKService.getDailyK?symbol=${encodeURIComponent(sinaSym)}&___qn=3`
      : `https://stock.finance.sina.com.cn/usstock/api/jsonp_v2.php/var%20_x=/US_MinKService.getMinK?symbol=${encodeURIComponent(sinaSym)}&type=${mode === '15m' ? '15' : '60'}&___qn=3`;

  const res = await fetchWithRetry(
    endpoint,
    { headers: SINA_HEADERS },
    { attempts: 2, timeoutMs: 5000, signal },
  );
  if (!res.ok) {
    throw new MarketProviderError(
      'UPSTREAM_ERROR',
      `美股公开备用源异常 (HTTP ${res.status})`,
      'yahoo',
      502,
    );
  }

  const text = await res.text();
  let candles = parseSinaUsKlines(text, mode);
  if (candles.length === 0) {
    throw new MarketProviderError(
      'EMPTY_DATA',
      `未获取到美股 ${cleanSymbol} 的历史 K 线数据，请确认代码是否正确。`,
      'yahoo',
      404,
    );
  }

  if (timeframe === '4h') {
    candles = aggregateTradingDayCandles(candles, 4, US_TZ);
  }
  if (endTime) {
    candles = candles.filter((c) => c.timestamp <= endTime);
  }
  return candles.slice(-limit);
}

async function fetchTencentUsTicker(
  cleanSymbol: string,
  signal?: AbortSignal,
): Promise<TickerSnapshot> {
  const qqSym = `us${cleanSymbol.replace('-', '.')}`;
  const res = await fetchWithRetry(
    `https://qt.gtimg.cn/q=${encodeURIComponent(qqSym)}`,
    { headers: QQ_HEADERS },
    { attempts: 2, timeoutMs: 4000, signal },
  );
  if (res.ok) {
    const buf = await res.arrayBuffer();
    let decoded: string;
    try {
      decoded = new TextDecoder('gbk').decode(buf);
    } catch {
      decoded = new TextDecoder('utf-8').decode(buf);
    }
    const parts = decoded.split('~');
    const lastPrice = parts[3] !== undefined ? Number(parts[3]) : Number.NaN;
    const prevClose = parts[4] !== undefined ? Number(parts[4]) : Number.NaN;
    const rawPct = parts[32] !== undefined ? Number(parts[32]) : Number.NaN;

    if (Number.isFinite(lastPrice) && lastPrice > 0) {
      const pct = Number.isFinite(rawPct)
        ? Number(rawPct.toFixed(2))
        : Number.isFinite(prevClose) && prevClose > 0
          ? Number((((lastPrice - prevClose) / prevClose) * 100).toFixed(2))
          : null;
      const session = getMarketSession('us_stock');
      const marketState =
        session === 'open' ? 'open' : session === 'extended' ? 'extended' : 'closed';
      return {
        lastPrice,
        priceChangePercent: pct,
        displayName: parts[1]?.trim() || undefined,
        marketState,
      };
    }
  }

  // Secondary fallback: derive ticker snapshot from latest 2 Sina daily bars
  const daily = await fetchSinaUsKlines(cleanSymbol, '1d', 2, undefined, signal);
  const last = daily.at(-1);
  const prev = daily.at(-2);
  if (!last) {
    throw new MarketProviderError('EMPTY_DATA', `未获取到美股 ${cleanSymbol} 行情快照`, 'yahoo', 404);
  }
  const pct =
    prev && prev.close > 0
      ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(2))
      : null;
  const session = getMarketSession('us_stock');
  return {
    lastPrice: last.close,
    priceChangePercent: pct,
    marketState: session === 'open' ? 'open' : session === 'extended' ? 'extended' : 'closed',
  };
}

async function fetchYahooRaw(
  symbol: string,
  qs: URLSearchParams,
  signal?: AbortSignal,
): Promise<YahooChartResponse> {
  const path = `/v8/finance/chart/${encodeURIComponent(symbol)}?${qs.toString()}`;
  const res = await fetchWithRetry(
    `https://query1.finance.yahoo.com${path}`,
    { headers: YAHOO_HEADERS },
    {
      attempts: 2,
      timeoutMs: 3500,
      fallbackUrls: [`https://query2.finance.yahoo.com${path}`],
      signal,
      useProxy: true,
    },
  );
  if (res.status === 403 || res.status === 429) {
    markYahooBlocked();
    throw new MarketProviderError(
      res.status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_ERROR',
      `Yahoo Finance 接口受限 (HTTP ${res.status})`,
      'yahoo',
      res.status,
    );
  }
  if (res.status === 404) {
    throw new MarketProviderError('INVALID_SYMBOL', `未找到美股代码 ${symbol}`, 'yahoo', 404);
  }
  if (!res.ok) {
    throw new MarketProviderError(
      'UPSTREAM_ERROR',
      `Yahoo Finance 上游异常 (HTTP ${res.status})`,
      'yahoo',
      502,
    );
  }
  return (await res.json()) as YahooChartResponse;
}

export const yahooAdapter: MarketAdapter = {
  capabilities: {
    providerId: 'yahoo',
    market: 'us_stock',
    supportedTimeframes: TIMEFRAMES,
    realtimeMode: 'poll',
  },

  async fetchKlines({
    symbol,
    timeframe,
    limit,
    endTime,
    signal,
  }: FetchKlinesParams): Promise<Candle[]> {
    const clean = normalizeSymbolForMarket('us_stock', symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效美股代码：${symbol}`, 'yahoo', 400);
    }

    if (!isYahooInCooldown()) {
      try {
        const { interval, range } = yahooIntervalAndRange(timeframe);
        const qs = new URLSearchParams({ interval, includePrePost: 'false' });
        if (endTime) {
          const spanSec =
            timeframe === '1d' ? 365 * 86400 : timeframe === '15m' ? 20 * 86400 : 90 * 86400;
          const p2 = Math.floor(endTime / 1000);
          qs.set('period1', String(Math.max(0, p2 - spanSec)));
          qs.set('period2', String(p2));
        } else {
          qs.set('range', range);
        }

        const raw = await fetchYahooRaw(clean, qs, signal);
        let { candles } = parseYahooChart(raw, clean);

        if (timeframe === '3m') {
          candles = resampleFixedMinutes(candles, 3, 'ny_session');
        } else if (timeframe === '4h') {
          candles = aggregateTradingDayCandles(candles, 4, US_TZ);
        }
        if (endTime) {
          candles = candles.filter((c) => c.timestamp <= endTime);
        }
        if (candles.length === 0) {
          throw new MarketProviderError('EMPTY_DATA', `未获取到 ${clean} 的历史 K 线数据`, 'yahoo', 404);
        }
        return candles.slice(-limit);
      } catch (err) {
        if (signal?.aborted) throw err;
        // Preserve explicit 404 INVALID_SYMBOL from Yahoo; fail over on 403/429/5xx/network errors
        if (err instanceof MarketProviderError && err.code === 'INVALID_SYMBOL') {
          throw err;
        }
      }
    }

    return fetchSinaUsKlines(clean, timeframe, limit, endTime, signal);
  },

  async fetchTicker({ symbol, signal }): Promise<TickerSnapshot> {
    const clean = normalizeSymbolForMarket('us_stock', symbol);
    if (!clean) {
      throw new MarketProviderError('INVALID_SYMBOL', `无效美股代码：${symbol}`, 'yahoo', 400);
    }

    if (!isYahooInCooldown()) {
      try {
        const raw = await fetchYahooRaw(
          clean,
          new URLSearchParams({ interval: '1d', range: '5d' }),
          signal,
        );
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
        if (Number.isFinite(lastPrice) && lastPrice > 0) {
          return {
            lastPrice,
            priceChangePercent: pct !== null ? Number(pct.toFixed(2)) : null,
            displayName: meta?.shortName ?? meta?.longName,
            marketState,
          };
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        if (err instanceof MarketProviderError && err.code === 'INVALID_SYMBOL') {
          throw err;
        }
      }
    }

    return fetchTencentUsTicker(clean, signal);
  },
};
