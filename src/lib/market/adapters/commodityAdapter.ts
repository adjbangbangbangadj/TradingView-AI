import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { resampleFixedMinutes } from '../aggregate';
import { mapCommodityInstrument } from '../catalog';
import { fetchWithRetry } from '../fetchWithRetry';
import { parseChinaDateToUtcMs, parseEastmoneyKlines } from './eastmoneyAdapter';
import { getMarketSession } from '../stream/sessions';
import { TIMEFRAME_MS, TIMEFRAMES, type Candle, type Timeframe } from '../../types';

const EM_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://quote.eastmoney.com/',
  Connection: 'close',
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
  return candles.map((c) => ({
    ...c,
    timestamp: Math.floor((c.timestamp - spanMs) / spanMs) * spanMs,
  }));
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

async function fetchSinaForexIntradayFallback(
  symbol: string,
  timeframe: Timeframe,
  limit: number,
  signal?: AbortSignal,
): Promise<Candle[]> {
  const fxSym = symbol === 'XAUUSD' ? 'fx_sxauusd' : symbol === 'XAGUSD' ? 'fx_sxagusd' : null;
  if (!fxSym) return [];

  const scale: 1 | 5 | 15 | 30 | 60 =
    timeframe === '1m' || timeframe === '2m' || timeframe === '3m'
      ? 1
      : timeframe === '5m'
        ? 5
        : timeframe === '15m'
          ? 15
          : timeframe === '30m'
            ? 30
            : 60;
  const mult = timeframe === '4h' ? 4 : timeframe === '3m' ? 3 : timeframe === '2m' ? 2 : 1;
  const datalen = Math.min(1023, limit * mult + 12);
  const url =
    `https://vip.stock.finance.sina.com.cn/forex/api/jsonp.php/var%20_DATA=/NewForexService.getMinKline` +
    `?symbol=${encodeURIComponent(fxSym)}&scale=${scale}&datalen=${datalen}`;

  const res = await fetchWithRetry(url, { headers: SINA_HEADERS }, { attempts: 2, timeoutMs: 6000, signal });
  if (!res.ok) return [];
  const raw = parseSinaForexIntradayKlines(await res.text(), symbol, scale);
  if (raw.length === 0) return [];

  // Align timestamps to canonical UTC open boundaries
  const spanMs = scale * 60_000;
  const aligned = raw.map((c) => ({ ...c, timestamp: Math.floor(c.timestamp / spanMs) * spanMs }));
  if (timeframe === '2m' || timeframe === '3m') {
    return resampleFixedMinutes(aligned, timeframe === '2m' ? 2 : 3, 'utc');
  }
  if (timeframe === '4h') {
    return aggregateUtc4hCandles(aligned);
  }
  return aligned;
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

    try {
      const res = await fetchWithRetry(
        `https://push2his.eastmoney.com${path}`,
        { headers: EM_HEADERS },
        {
          attempts: 4,
          timeoutMs: 5000,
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
        const raw = parseEastmoneyKlines(rows);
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

    if (candles.length === 0) {
      try {
        candles =
          timeframe === '1d'
            ? await fetchSinaDailyFallback(spec.sinaDailySymbol, limit, signal)
            : await fetchSinaForexIntradayFallback(spec.symbol, timeframe, limit, signal);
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
    const quote = await fetchSinaCommodityQuote(spec.sinaCode, signal);
    if (quote) {
      return {
        lastPrice: quote.price,
        priceChangePercent: quote.priceChangePercent,
        displayName: quote.displayName ?? spec.displayName,
        marketState: session === 'open' ? 'open' : 'closed',
      };
    }

    // Fallback to latest daily kline close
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
      priceChangePercent: pct,
      displayName: spec.displayName,
      marketState: session === 'open' ? 'open' : 'closed',
    };
  },
};
