import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { aggregateTradingDayCandles, resampleFixedMinutes } from '../aggregate';
import { resolveEastmoneyUsSecid } from '../eastmoneyUsSecid';
import { fetchWithRetry } from '../fetchWithRetry';
import { parseEastmoneyKlines } from './eastmoneyAdapter';
import { getLocalClock, getMarketSession } from '../stream/sessions';
import { TIMEFRAME_MS, TIMEFRAMES, type Candle, type Timeframe } from '../../types';

const US_TZ = 'America/New_York';

const EM_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://quote.eastmoney.com/',
  Connection: 'close',
};

const EM_UT = 'fa5fd1943c7b386f172d6893dbfba10b';

interface EastmoneyKlineResponse {
  rc?: number;
  data?: {
    code?: string;
    name?: string;
    decimal?: number;
    preKPrice?: number;
    klines?: string[];
  } | null;
}

interface EastmoneyQuoteResponse {
  rc?: number;
  data?: {
    f43?: number;
    f47?: number;
    f58?: string;
    f59?: number;
    f60?: number;
    f170?: number;
  } | null;
}

function nyLocalToUtcMs(year: number, month: number, day: number, hour: number, minute: number): number {
  const guess = Date.UTC(year, month - 1, day, hour + 5, minute);
  const actual = getLocalClock(guess, US_TZ);
  const diffMins = (actual.hour - hour) * 60 + (actual.minute - minute);
  return guess - diffMins * 60_000;
}

function kltForUsTimeframe(tf: Timeframe): string {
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

function formatChinaEndDate(ms: number): string {
  const d = new Date(ms + 8 * 3_600_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

/**
 * Convert Eastmoney US `push2his` timestamps to canonical NY/UTC OPEN timestamps
 * matching Alpaca & Yahoo Finance so switching US providers or streaming live ticks
 * never creates duplicate offset candles:
 *
 * - Intraday (`1m/5m/15m/30m/1h`): Eastmoney emits `Asia/Shanghai` BAR-CLOSE timestamps.
 *   For `1h`, the final US regular-session bar (15:30-16:00 NY) is 30 minutes wide and closes at 16:00 NY.
 * - Daily (`1d`): Eastmoney emits `YYYY-MM-DD` (US trading date) parsed as midnight+08:00;
 *   map to `09:30 America/New_York` open time (DST-aware).
 */
export function normalizeEastmoneyUsCandles(rawRows: readonly string[], sourceTf: '1m' | '5m' | '15m' | '30m' | '1h' | '1d'): Candle[] {
  if (sourceTf === '1d') {
    const out: Candle[] = [];
    for (const row of rawRows) {
      const p = row.split(',');
      if (p.length < 6) continue;
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p[0]!.trim());
      if (!m) continue;
      const timestamp = nyLocalToUtcMs(Number(m[1]), Number(m[2]), Number(m[3]), 9, 30);
      const open = Number(p[1]);
      const close = Number(p[2]);
      const high = Number(p[3]);
      const low = Number(p[4]);
      const volume = Number(p[5]);
      if ([timestamp, open, high, low, close, volume].every(Number.isFinite)) {
        out.push({ timestamp, open, high, low, close, volume });
      }
    }
    return out;
  }

  const parsed = parseEastmoneyKlines(rawRows);
  const spanMs = TIMEFRAME_MS[sourceTf];

  return parsed.map((c) => {
    if (sourceTf === '1h') {
      // Check if bar close time in America/New_York is 16:00 (final 30-min bar: 15:30-16:00 NY)
      const nyClose = getLocalClock(c.timestamp, US_TZ);
      if (nyClose.hour === 16 && nyClose.minute === 0) {
        return { ...c, timestamp: c.timestamp - 30 * 60_000 };
      }
    }
    return { ...c, timestamp: c.timestamp - spanMs };
  });
}

/**
 * Parse Eastmoney US push2 quote (`f43`, `f59` dynamic decimals, `f170` change%*100).
 * US stocks commonly use `f59 = 3` (divide by 1000, NOT hardcoded 100).
 */
export function parseEastmoneyUsQuote(
  raw: EastmoneyQuoteResponse | null | undefined,
  fallbackDecimals = 3,
): { price: number; dayVolume?: number; priceChangePercent: number | null; displayName?: string; decimals: number } | null {
  const d = raw?.data;
  if (!d || typeof d !== 'object') return null;
  const f43 = Number(d.f43);
  if (!Number.isFinite(f43) || f43 <= 0) return null;

  const decimals =
    typeof d.f59 === 'number' && Number.isFinite(d.f59) && d.f59 >= 0 && d.f59 <= 6
      ? d.f59
      : fallbackDecimals;
  const scale = 10 ** decimals;
  const price = Number((f43 / scale).toFixed(4));
  const f47 = Number(d.f47);
  const f170 = Number(d.f170);

  return {
    price,
    ...(Number.isFinite(f47) && f47 >= 0 ? { dayVolume: f47 } : {}),
    priceChangePercent: Number.isFinite(f170) ? Number((f170 / 100).toFixed(2)) : null,
    displayName: typeof d.f58 === 'string' && d.f58.trim() ? d.f58.trim() : undefined,
    decimals,
  };
}

export const eastmoneyUsAdapter: MarketAdapter = {
  capabilities: {
    providerId: 'eastmoney_us',
    market: 'us_stock',
    supportedTimeframes: TIMEFRAMES,
    realtimeMode: 'poll',
    requiresKey: false,
  },

  async fetchKlines({ symbol, timeframe, limit, endTime, signal }: FetchKlinesParams): Promise<Candle[]> {
    const resolved = await resolveEastmoneyUsSecid(symbol, signal);
    const klt = kltForUsTimeframe(timeframe);
    const mult = timeframe === '4h' ? 4 : timeframe === '3m' ? 3 : timeframe === '2m' ? 2 : 1;
    const upstreamLimit = mult > 1 ? Math.min(1000, limit * mult + 12) : Math.min(1000, limit);
    const endDate = endTime ? formatChinaEndDate(endTime) : '20500101';

    const qs = new URLSearchParams({
      secid: resolved.secid,
      klt,
      fqt: '1', // 前复权
      lmt: String(upstreamLimit),
      end: endDate,
      fields1: 'f1,f2,f3,f4,f5,f6',
      fields2: 'f51,f52,f53,f54,f55,f56',
    });
    const path = `/api/qt/stock/kline/get?${qs.toString()}`;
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

    if (res.status === 429) {
      throw new MarketProviderError('RATE_LIMITED', '东方财富美股接口触发限流，请稍后重试。', 'eastmoney_us', 429);
    }
    if (!res.ok) {
      throw new MarketProviderError('UPSTREAM_ERROR', `东方财富美股接口异常 (HTTP ${res.status})`, 'eastmoney_us', 502);
    }

    const json = (await res.json()) as EastmoneyKlineResponse;
    const rows = json.data?.klines ?? [];
    if (rows.length === 0) {
      throw new MarketProviderError(
        'EMPTY_DATA',
        `东方财富美股未返回 ${resolved.symbol} 的 ${timeframe} K 线数据`,
        'eastmoney_us',
        404,
      );
    }

    const sourceTf: '1m' | '5m' | '15m' | '30m' | '1h' | '1d' =
      timeframe === '2m' || timeframe === '3m'
        ? '1m'
        : timeframe === '4h'
          ? '1h'
          : timeframe;

    let candles = normalizeEastmoneyUsCandles(rows, sourceTf);
    if (timeframe === '2m' || timeframe === '3m') {
      candles = resampleFixedMinutes(candles, timeframe === '2m' ? 2 : 3, 'ny_session');
    } else if (timeframe === '4h') {
      candles = aggregateTradingDayCandles(candles, 4, US_TZ);
    }

    if (endTime) {
      candles = candles.filter((c) => c.timestamp <= endTime);
    }
    if (candles.length === 0) {
      throw new MarketProviderError(
        'EMPTY_DATA',
        `东方财富美股未返回 ${resolved.symbol} 的有效 K 线`,
        'eastmoney_us',
        404,
      );
    }
    return candles.slice(-limit);
  },

  async fetchTicker({ symbol, signal }): Promise<TickerSnapshot> {
    const resolved = await resolveEastmoneyUsSecid(symbol, signal);
    const session = getMarketSession('us_stock');
    const marketState = session === 'open' ? 'open' : session === 'extended' ? 'extended' : 'closed';

    try {
      const url =
        `https://push2.eastmoney.com/api/qt/stock/get?secid=${encodeURIComponent(resolved.secid)}` +
        `&fields=f43,f47,f58,f59,f60,f170&ut=${EM_UT}&invt=2`;
      const res = await fetchWithRetry(url, { headers: EM_HEADERS }, { attempts: 2, timeoutMs: 4500, signal });
      if (res.ok) {
        const q = parseEastmoneyUsQuote((await res.json()) as EastmoneyQuoteResponse, 3);
        if (q) {
          return {
            lastPrice: q.price,
            priceChangePercent: q.priceChangePercent,
            displayName: q.displayName ?? resolved.displayName,
            marketState,
          };
        }
      }
    } catch (e) {
      if (signal?.aborted) throw e;
    }

    // Fallback to latest 2 daily bars
    const bars = await this.fetchKlines({ symbol: resolved.symbol, timeframe: '1d', limit: 2, signal });
    const last = bars.at(-1);
    const prev = bars.at(-2);
    if (!last) {
      throw new MarketProviderError('EMPTY_DATA', `未获取到美股 ${resolved.symbol} 最新行情`, 'eastmoney_us', 404);
    }
    const pct =
      prev && prev.close > 0 ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(2)) : null;
    return {
      lastPrice: last.close,
      priceChangePercent: pct,
      displayName: resolved.displayName,
      marketState,
    };
  },
};
