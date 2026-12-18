import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { resampleFixedMinutes } from '../aggregate';
import { mapIndexFuturesInstrument } from '../catalog';
import { fetchWithRetry } from '../fetchWithRetry';
import {
  aggregateUtc4hCandles,
  fetchSinaCommodityQuote,
  normalizeCommodityIntradayCandles,
} from './commodityAdapter';
import { parseChinaDateToUtcMs, parseEastmoneyKlines } from './eastmoneyAdapter';
import { getIndexFuturesSession } from '../stream/sessions';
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

export interface SinaCffexQuote {
  price: number;
  prevClose: number | null;
  priceChangePercent: number | null;
  volume: number;
}

/**
 * Parse Sina CFFEX real-time quote (`hq.sinajs.cn/list=CFF_RE_IF0`):
 * `0=open, 1=high, 2=low, 3=price, 4=volume, ..., 13=prevClose, 14=prevSettle`
 */
export function parseSinaCffexQuote(body: string, sinaCode: string): SinaCffexQuote | null {
  const re = new RegExp(`hq_str_${sinaCode}\\s*=\\s*"([^"]*)"`);
  const match = re.exec(body);
  if (!match || !match[1]) return null;
  const f = match[1].split(',');
  if (f.length < 15) return null;
  const price = Number(f[3]);
  if (!Number.isFinite(price) || price <= 0) return null;
  const prevRaw = Number(f[14] || f[13]);
  const prevClose = Number.isFinite(prevRaw) && prevRaw > 0 ? prevRaw : null;
  const priceChangePercent =
    prevClose !== null ? Number((((price - prevClose) / prevClose) * 100).toFixed(4)) : null;
  const volume = Number(f[4]);
  return {
    price,
    prevClose,
    priceChangePercent,
    volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
  };
}

export async function fetchSinaCffexQuote(
  sinaCode: string,
  signal?: AbortSignal,
): Promise<SinaCffexQuote | null> {
  const url = `https://hq.sinajs.cn/list=${encodeURIComponent(sinaCode)}`;
  const res = await fetchWithRetry(url, { headers: SINA_HEADERS }, { attempts: 2, timeoutMs: 5000, signal });
  if (!res.ok) return null;
  const text = await res.text();
  return parseSinaCffexQuote(text, sinaCode);
}

/**
 * Fetch clean historical klines for domestic CFFEX index futures (IF0/IC0/IH0/IM0)
 * from Sina `InnerFuturesNewService` (immune to Eastmoney continuous-contract scaling glitches).
 */
async function fetchSinaInnerFuturesKlines(
  innerSymbol: string,
  timeframe: Timeframe,
  limit: number,
  endTime?: number,
  signal?: AbortSignal,
): Promise<Candle[]> {
  const sinaType =
    timeframe === '1m' || timeframe === '2m' || timeframe === '3m'
      ? '1'
      : timeframe === '5m'
        ? '5'
        : timeframe === '15m'
          ? '15'
          : timeframe === '30m'
            ? '30'
            : '60';
  const url =
    timeframe === '1d'
      ? `https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_DATA=/InnerFuturesNewService.getDailyKLine?symbol=${encodeURIComponent(innerSymbol)}`
      : `https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_DATA=/InnerFuturesNewService.getFewMinLine?symbol=${encodeURIComponent(innerSymbol)}&type=${sinaType}`;

  const res = await fetchWithRetry(url, { headers: SINA_HEADERS }, { attempts: 2, timeoutMs: 7000, signal });
  if (!res.ok) {
    throw new MarketProviderError(
      'UPSTREAM_ERROR',
      `新浪中金所股指期货接口异常 (HTTP ${res.status})`,
      'eastmoney_futures',
      502,
    );
  }
  const text = await res.text();
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return [];

  const rows = JSON.parse(text.slice(start, end + 1)) as Array<{
    d?: string;
    o?: string;
    h?: string;
    l?: string;
    c?: string;
    v?: string;
  }>;

  const raw: Candle[] = [];
  for (const r of rows) {
    if (!r.d) continue;
    const timestamp = parseChinaDateToUtcMs(r.d);
    const open = Number(r.o);
    const high = Number(r.h);
    const low = Number(r.l);
    const close = Number(r.c);
    const volume = Number(r.v ?? 0);
    if ([timestamp, open, high, low, close].every(Number.isFinite) && close > 0) {
      raw.push({ timestamp, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
    }
  }

  let candles: Candle[];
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

  const filtered = endTime ? candles.filter((c) => c.timestamp < endTime) : candles;
  return filtered.slice(-limit);
}

function kltForFuturesTimeframe(tf: Timeframe): string {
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

export const indexFuturesAdapter: MarketAdapter = {
  capabilities: {
    providerId: 'eastmoney_futures',
    market: 'index_futures',
    supportedTimeframes: TIMEFRAMES,
    realtimeMode: 'poll',
    requiresKey: false,
  },

  async fetchKlines({ symbol, timeframe, limit, endTime, signal }: FetchKlinesParams): Promise<Candle[]> {
    const spec = mapIndexFuturesInstrument(symbol);
    if (!spec) {
      throw new MarketProviderError(
        'INVALID_SYMBOL',
        `暂不支持的股指期货代码 "${symbol}"，请输入 NQ、ES、YM、IF、IC、IH、IM 或 HSI`,
        'eastmoney_futures',
        400,
      );
    }

    // Domestic CFFEX (IF/IC/IH/IM): use Sina InnerFuturesNewService (clean continuous series + exact CFF_RE_* quote match)
    if (spec.sinaInnerSymbol) {
      const candles = await fetchSinaInnerFuturesKlines(spec.sinaInnerSymbol, timeframe, limit, endTime, signal);
      if (candles.length === 0) {
        throw new MarketProviderError(
          'EMPTY_DATA',
          `未获取到 ${spec.symbol}（${spec.displayName}）的 ${timeframe} K 线数据`,
          'eastmoney_futures',
          502,
        );
      }
      return candles;
    }

    const mult = timeframe === '4h' ? 4 : timeframe === '3m' ? 3 : timeframe === '2m' ? 2 : 1;
    const upstreamLimit = mult > 1 ? Math.min(1000, limit * mult + 10) : Math.min(1000, limit);
    const endParam = endTime
      ? new Date(endTime + 8 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '')
      : '20500101';
    const path =
      `/api/qt/stock/kline/get?secid=${encodeURIComponent(spec.secid)}` +
      `&klt=${kltForFuturesTimeframe(timeframe)}&fqt=0&lmt=${upstreamLimit}&end=${endParam}` +
      `&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56`;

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
        `东方财富股指期货接口异常 (HTTP ${res.status})`,
        'eastmoney_futures',
        502,
      );
    }

    const json = (await res.json()) as EastmoneyKlineResponse;
    const rows = json.data?.klines;
    if (!rows || rows.length === 0) {
      throw new MarketProviderError(
        'EMPTY_DATA',
        `未获取到 ${spec.symbol}（${spec.displayName}）的 ${timeframe} K 线数据`,
        'eastmoney_futures',
        502,
      );
    }

    const raw = parseEastmoneyKlines(rows);
    let candles: Candle[];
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

    const filtered = endTime ? candles.filter((c) => c.timestamp < endTime) : candles;
    return filtered.slice(-limit);
  },

  async fetchTicker({ symbol, signal }): Promise<TickerSnapshot> {
    const spec = mapIndexFuturesInstrument(symbol);
    if (!spec) {
      throw new MarketProviderError(
        'INVALID_SYMBOL',
        `暂不支持的股指期货代码 "${symbol}"`,
        'eastmoney_futures',
        400,
      );
    }

    const session = getIndexFuturesSession(spec.region);

    // Domestic CFFEX (IF/IC/IH/IM): Sina CFF_RE_* real-time quote
    if (spec.sinaInnerSymbol && spec.sinaCode) {
      const quote = await fetchSinaCffexQuote(spec.sinaCode, signal);
      if (quote) {
        return {
          lastPrice: quote.price,
          priceChangePercent: quote.priceChangePercent,
          displayName: spec.displayName,
          marketState: session === 'open' ? 'open' : 'closed',
        };
      }
    }

    // US & HK index futures: fast Sina hf_* real-time quote
    if (spec.sinaCode && !spec.sinaInnerSymbol) {
      const quote = await fetchSinaCommodityQuote(spec.sinaCode, signal);
      if (quote) {
        return {
          lastPrice: quote.price,
          priceChangePercent: quote.priceChangePercent,
          displayName: spec.displayName,
          marketState: session === 'open' ? 'open' : 'closed',
        };
      }
    }

    // Fallback to latest daily kline close
    const bars = await this.fetchKlines({ symbol: spec.symbol, timeframe: '1d', limit: 2, signal });
    const last = bars.at(-1);
    const prev = bars.length >= 2 ? bars.at(-2) : undefined;
    if (!last) {
      throw new MarketProviderError('EMPTY_DATA', `无法获取 ${spec.symbol} 最新行情`, 'eastmoney_futures', 502);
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
