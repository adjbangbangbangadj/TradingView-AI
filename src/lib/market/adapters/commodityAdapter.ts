import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { resampleFixedMinutes } from '../aggregate';
import { isSpotMetal, mapCommodityInstrument } from '../catalog';
import { fetchWithRetry } from '../fetchWithRetry';
import { parseChinaDateToUtcMs, parseEastmoneyKlines } from './eastmoneyAdapter';
import { fetchEastmoneyPush2Json } from '../stream/eastmoneyPush2';
import { getMarketSession } from '../stream/sessions';
import { TIMEFRAME_MS, TIMEFRAMES, type Candle, type Timeframe } from '../../types';

const EM_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://quote.eastmoney.com/',
};

const SINA_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://finance.sina.com.cn/',
};

interface EastmoneyKlineResponse {
  rc?: number;
  data?: {
    code?: string;
    name?: string;
    preKPrice?: number;
    klines?: string[];
  } | null;
}

export interface SinaCommodityQuote {
  price: number;
  prevClose: number | null;
  priceChangePercent: number | null;
  high: number | null;
  low: number | null;
  open: number | null;
  displayName?: string;
}

/**
 * Parse Sina `hq.sinajs.cn/list=hf_XAU` response line:
 * `var hq_str_hf_XAU="price,prevClose,bid,ask,high,low,time,prevSettle,open,...,date,name";`
 */
export function parseSinaCommodityQuote(body: string, sinaCode: string): SinaCommodityQuote | null {
  const re = new RegExp(`hq_str_${sinaCode}\\s*=\\s*"([^"]*)"`);
  const match = re.exec(body);
  if (!match || !match[1]) return null;
  const fields = match[1].split(',');
  if (fields.length < 9) return null;

  const price = Number(fields[0]);
  if (!Number.isFinite(price) || price <= 0) return null;

  const prevCloseCandidate = Number(fields[7] || fields[1]);
  const prevClose = Number.isFinite(prevCloseCandidate) && prevCloseCandidate > 0 ? prevCloseCandidate : null;
  const priceChangePercent =
    prevClose !== null ? Number((((price - prevClose) / prevClose) * 100).toFixed(4)) : null;

  const high = Number(fields[4]);
  const low = Number(fields[5]);
  const open = Number(fields[8]);
  const displayName = fields[13]?.trim() || undefined;

  return {
    price,
    prevClose,
    priceChangePercent,
    high: Number.isFinite(high) && high > 0 ? high : null,
    low: Number.isFinite(low) && low > 0 ? low : null,
    open: Number.isFinite(open) && open > 0 ? open : null,
    displayName,
  };
}

export async function fetchSinaCommodityQuote(
  sinaCode: string,
  signal?: AbortSignal,
): Promise<SinaCommodityQuote | null> {
  const url = `https://hq.sinajs.cn/list=${encodeURIComponent(sinaCode)}`;
  const res = await fetchWithRetry(
    url,
    { headers: SINA_HEADERS },
    { attempts: 2, timeoutMs: 5000, signal },
  );
  if (!res.ok) return null;
  const buf = await res.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder('gbk').decode(buf);
  } catch {
    text = new TextDecoder('utf-8').decode(buf);
  }
  return parseSinaCommodityQuote(text, sinaCode);
}

/**
 * Convert Eastmoney intraday bar-close timestamps (e.g. 10:45 for 15m, 09:00 for 1h)
 * into canonical UTC bar-open timestamps so 15m/1h/4h align deterministically with LiveCandleAggregator.
 */
export function normalizeCommodityIntradayCandles(candles: readonly Candle[], spanMs: number): Candle[] {
  // A session may end with a partial bar (06:00–06:15 even on a 1h chart).
  // Locate the final millisecond of the interval, not a full span before the close.
  const byOpen = new Map<number, Candle>();
  for (const c of candles) {
    const timestamp = Math.floor((c.timestamp - 1) / spanMs) * spanMs;
    byOpen.set(timestamp, { ...c, timestamp });
  }
  return [...byOpen.values()].sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * Deterministically aggregate 1h UTC-open candles into 4h UTC-open buckets.
 */
export function aggregateUtc4hCandles(candles1h: readonly Candle[]): Candle[] {
  if (candles1h.length === 0) return [];
  const span = TIMEFRAME_MS['4h'];
  const sorted = [...candles1h].sort((a, b) => a.timestamp - b.timestamp);
  const out: Candle[] = [];
  let current: Candle | null = null;

  for (const c of sorted) {
    const bucketTs = Math.floor(c.timestamp / span) * span;
    if (!current || current.timestamp !== bucketTs) {
      if (current) out.push(current);
      current = { ...c, timestamp: bucketTs };
    } else {
      current.high = Math.max(current.high, c.high);
      current.low = Math.min(current.low, c.low);
      current.close = c.close;
      current.volume = Number((current.volume + c.volume).toFixed(6));
    }
  }
  if (current) out.push(current);
  return out;
}

/**
 * Parse Sina Forex intraday JSONP (`NewForexService.getMinKline?symbol=fx_sxauusd&scale=5&datalen=...`).
 * Note: For `scale >= 5`, Sina divides `fx_sxauusd` by 10,000 (e.g. `0.3676 -> 3676.00`)
 * and `fx_sxagusd` by 100 (e.g. `0.4276 -> 42.76`), whereas `scale=1` is unscaled.
 */
export function parseSinaForexIntradayKlines(
  rawText: string,
  symbol: string,
  scale: 1 | 5 | 15 | 30 | 60,
): Candle[] {
  const start = rawText.indexOf('[');
  const end = rawText.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return [];
  let rows: Array<{ d?: string; o?: string; h?: string; l?: string; c?: string }>;
  try {
    rows = JSON.parse(rawText.slice(start, end + 1)) as typeof rows;
  } catch {
    return [];
  }
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const firstClose = Number(rows[0]?.c);
  let mult = 1;
  if (scale >= 5 && Number.isFinite(firstClose) && firstClose > 0) {
    if (symbol === 'XAUUSD' && firstClose < 10) mult = 10_000;
    else if (symbol === 'XAGUSD' && firstClose < 5) mult = 100;
  }

  const out: Candle[] = [];
  for (const r of rows) {
    if (!r.d) continue;
    const timestamp = parseChinaDateToUtcMs(r.d);
    const open = Number((Number(r.o) * mult).toFixed(4));
    const high = Number((Number(r.h) * mult).toFixed(4));
    const low = Number((Number(r.l) * mult).toFixed(4));
    const close = Number((Number(r.c) * mult).toFixed(4));
    if ([timestamp, open, high, low, close].every(Number.isFinite) && close > 0) {
      out.push({ timestamp, open, high, low, close, volume: 0 });
    }
  }
  return out;
}

async function fetchSinaDailyFallback(
  sinaDailySymbol: string,
  limit: number,
  signal?: AbortSignal,
): Promise<Candle[]> {
  const url = `https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_DATA=/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=${encodeURIComponent(sinaDailySymbol)}`;
  const res = await fetchWithRetry(url, { headers: SINA_HEADERS }, { attempts: 2, timeoutMs: 6000, signal });
  if (!res.ok) return [];
  const text = await res.text();
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return [];
  const rows = JSON.parse(text.slice(start, end + 1)) as Array<{
    date?: string;
    open?: string;
    high?: string;
    low?: string;
    close?: string;
    volume?: string;
  }>;
  const out: Candle[] = [];
  for (const r of rows) {
    if (!r.date) continue;
    const timestamp = parseChinaDateToUtcMs(r.date);
    const open = Number(r.open);
    const high = Number(r.high);
    const low = Number(r.low);
    const close = Number(r.close);
    const volume = Number(r.volume ?? 0);
    if ([timestamp, open, high, low, close].every(Number.isFinite)) {
      out.push({ timestamp, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
    }
  }
  return out.slice(-limit);
}

interface SpotTrends {
  data?: { market?: number; code?: string; trends?: string[] } | null;
}

// The intraday feed contains a zero-duration session-open marker followed by
// minute-close rows. Reject gaps instead of creating partial synthetic candles.
export function parseSpotTrends(
  raw: SpotTrends, secid: string, timeframe: Timeframe,
): Candle[] {
  const data = raw.data;
  if (!data || `${data.market}.${data.code}` !== secid || !Array.isArray(data.trends)) return [];
  if (TIMEFRAME_MS[timeframe] > TIMEFRAME_MS['1h']) return [];
  const rows = parseEastmoneyKlines(data.trends);
  if (rows.length < 2 || rows.length !== data.trends.length) return [];
  const first = rows[0]!;
  if (first.timestamp % TIMEFRAME_MS['1h'] !== 0 || first.high !== first.low) return [];
  for (let i = 1; i < rows.length; i++) {
    const b = rows[i]!;
    if (b.timestamp - rows[i - 1]!.timestamp !== 60000 || b.low <= 0 ||
        b.low > Math.min(b.open, b.close) || b.high < Math.max(b.open, b.close) || b.volume < 0) return [];
  }
  const minutes = normalizeCommodityIntradayCandles(rows.slice(1), 60_000);
  return resampleFixedMinutes(minutes, TIMEFRAME_MS[timeframe] / 60_000, 'utc');
}

async function fetchSpotTrends(secid: string, timeframe: Timeframe, signal?: AbortSignal) {
  const path = '/api/qt/stock/trends2/get?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13' +
    '&fields2=f51,f52,f53,f54,f55,f56,f57,f58&ndays=1&iscr=0&iscca=0&secid=' + encodeURIComponent(secid);
  const result = await fetchEastmoneyPush2Json<SpotTrends>(path, {
    headers: EM_HEADERS, signal: signal ?? AbortSignal.timeout(3000),
    timeoutMs: 700, totalTimeoutMs: 1800,
  });
  return result ? parseSpotTrends(result.data, secid, timeframe) : [];
}

function kltForCommodityTimeframe(tf: Timeframe): string {
  switch (tf) {
    case '1m':
    case '2m':
    case '3m':
      return '1';
    case '5m':
      return '5';
    case '15m':
      return '15';
    case '30m':
      return '30';
    case '1h':
    case '4h':
      return '60';
    case '1d':
      return '101';
  }
}

export const commodityAdapter: MarketAdapter = {
  capabilities: {
    providerId: 'eastmoney_commodity',
    market: 'commodity',
    supportedTimeframes: TIMEFRAMES,
    realtimeMode: 'poll',
    requiresKey: false,
  },

  async fetchKlines({ symbol, timeframe, limit, endTime, signal }: FetchKlinesParams): Promise<Candle[]> {
    const spec = mapCommodityInstrument(symbol);
    if (!spec) {
      throw new MarketProviderError(
        'INVALID_SYMBOL',
        `暂不支持的贵金属/大宗代码 "${symbol}"，请输入 XAUUSD、XAGUSD、GC、SI 或 WTI`,
        'eastmoney_commodity',
        400,
      );
    }

    const mult = timeframe === '4h' ? 4 : timeframe === '3m' ? 3 : timeframe === '2m' ? 2 : 1;
    const upstreamLimit = mult > 1 ? Math.min(1000, limit * mult + 10) : Math.min(1000, limit);
    const endParam = endTime
      ? new Date(endTime + 8 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '')
      : '20500101';
    const path =
      `/api/qt/stock/kline/get?secid=${encodeURIComponent(spec.secid)}` +
      `&klt=${kltForCommodityTimeframe(timeframe)}&fqt=0&lmt=${upstreamLimit}&end=${endParam}` +
      `&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56`;

    let candles: Candle[] = [];
    let primaryErr: unknown = null;
    const canUseTrends = isSpotMetal(spec.symbol) && !endTime && TIMEFRAME_MS[timeframe] <= TIMEFRAME_MS['1h'];

    try {
      const res = await fetchWithRetry(
        `https://push2his.eastmoney.com${path}`,
        { headers: EM_HEADERS },
        {
          attempts: canUseTrends ? 2 : 4,
          timeoutMs: canUseTrends ? 2400 : 5000,
          fallbackUrls: [
            `https://82.push2his.eastmoney.com${path}`,
            `https://33.push2his.eastmoney.com${path}`,
            `https://62.push2his.eastmoney.com${path}`,
          ],
          signal,
        },
      );
      if (!res.ok) {
        throw new MarketProviderError(
          'UPSTREAM_ERROR',
          `东方财富国际贵金属接口异常 (HTTP ${res.status})`,
          'eastmoney_commodity',
          502,
        );
      }
      const json = (await res.json()) as EastmoneyKlineResponse;
      const rows = json.data?.klines;
      if (rows && rows.length > 0) {
        const raw = parseEastmoneyKlines(rows).filter((bar) =>
          bar.high >= Math.max(bar.open, bar.close) &&
          bar.low <= Math.min(bar.open, bar.close) &&
          bar.volume >= 0 &&
          (!isSpotMetal(spec.symbol) || bar.low > 0),
        );
        if (timeframe === '1m') {
          candles = normalizeCommodityIntradayCandles(raw, TIMEFRAME_MS['1m']);
        } else if (timeframe === '2m' || timeframe === '3m') {
          const open1m = normalizeCommodityIntradayCandles(raw, TIMEFRAME_MS['1m']);
          candles = resampleFixedMinutes(open1m, timeframe === '2m' ? 2 : 3, 'utc');
        } else if (timeframe === '5m' || timeframe === '15m' || timeframe === '30m' || timeframe === '1h') {
          candles = normalizeCommodityIntradayCandles(raw, TIMEFRAME_MS[timeframe]);
        } else if (timeframe === '4h') {
          const normalized1h = normalizeCommodityIntradayCandles(raw, TIMEFRAME_MS['1h']);
          candles = aggregateUtc4hCandles(normalized1h);
        } else {
          candles = raw;
        }
      }
    } catch (err) {
      primaryErr = err;
    }

    if (!candles.length && canUseTrends && !signal?.aborted) {
      try {
        candles = await fetchSpotTrends(spec.secid, timeframe, signal);
      } catch {
        // Preserve the primary error if both endpoints are unavailable.
      }
    }

    // Never silently replace an Eastmoney spot chart with a different OTC price series.
    if (candles.length === 0 && timeframe === '1d' && !isSpotMetal(spec.symbol)) {
      try {
        candles = await fetchSinaDailyFallback(spec.sinaDailySymbol, limit, signal);
      } catch {
        // surface primaryErr below
      }
    }

    if (candles.length === 0) {
      if (primaryErr instanceof MarketProviderError) throw primaryErr;
      throw new MarketProviderError(
        'EMPTY_DATA',
        `未获取到 ${spec.symbol}（${spec.displayName}）的 ${timeframe} K 线数据${primaryErr instanceof Error ? `：${primaryErr.message}` : ''}`,
        'eastmoney_commodity',
        502,
      );
    }

    const filtered = endTime ? candles.filter((c) => c.timestamp < endTime) : candles;
    return filtered.slice(-limit);
  },

  async fetchTicker({ symbol, signal }): Promise<TickerSnapshot> {
    const spec = mapCommodityInstrument(symbol);
    if (!spec) {
      throw new MarketProviderError(
        'INVALID_SYMBOL',
        `暂不支持的贵金属/大宗代码 "${symbol}"`,
        'eastmoney_commodity',
        400,
      );
    }

    const session = getMarketSession('commodity');
    const quote = isSpotMetal(spec.symbol) ? null : await fetchSinaCommodityQuote(spec.sinaCode, signal);
    if (quote) {
      return {
        lastPrice: quote.price,
        priceChangePercent: quote.priceChangePercent,
        displayName: quote.displayName ?? spec.displayName,
        marketState: session === 'open' ? 'open' : 'closed',
      };
    }

    // Spot change and chart prices must use the same trading-day close.
    const bars = await this.fetchKlines({ symbol: spec.symbol, timeframe: '1d', limit: 2, signal });
    const last = bars.at(-1);
    const prev = bars.length >= 2 ? bars.at(-2) : undefined;
    if (!last) {
      throw new MarketProviderError('EMPTY_DATA', `无法获取 ${spec.symbol} 最新行情`, 'eastmoney_commodity', 502);
    }
    const pct =
      prev && prev.close > 0 ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(4)) : null;
    return {
      lastPrice: last.close,
      previousClose: prev?.close,
      priceChangePercent: pct,
      displayName: spec.displayName,
      marketState: session === 'open' ? 'open' : 'closed',
    };
  },
};
