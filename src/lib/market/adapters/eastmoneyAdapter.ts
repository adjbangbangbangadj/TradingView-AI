import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { mapAShareSecid } from '../catalog';
import { fetchWithRetry } from '../fetchWithRetry';
import type { Candle, Timeframe } from '../../types';

const EM_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://quote.eastmoney.com/',
  Connection: 'close',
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

/**
 * Parse Eastmoney China-local datetime string ("2026-01-05" or "2026-01-05 10:30") into UTC ms.
 */
export function parseChinaDateToUtcMs(dateStr: string): number {
  const s = dateStr.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return Date.parse(`${s}T00:00:00+08:00`);
  }
  const m = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) {
    return Date.parse(`${m[1]}T${m[2]}:${m[3] ?? '00'}+08:00`);
  }
  return Date.parse(s);
}

/**
 * Parse Eastmoney kline CSV rows: "time,open,close,high,low,vol,amount,..."
 * Note Eastmoney column order is: 0=time, 1=open, 2=close, 3=high, 4=low, 5=volume!
 */
export function parseEastmoneyKlines(rows: readonly string[]): Candle[] {
  const out: Candle[] = [];
  for (const row of rows) {
    const p = row.split(',');
    if (p.length < 6) continue;
    const timestamp = parseChinaDateToUtcMs(p[0]!);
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

function kltForTimeframe(tf: Timeframe): string {
  switch (tf) {
    case '15m':
      return '15';
    case '1h':
      return '60';
    case '1d':
      return '101';
    case '4h':
      throw new MarketProviderError(
        'UNSUPPORTED_TIMEFRAME',
        'A 股每个交易日仅 4 小时，不支持 4h 周期，请使用 15m、1h 或 1d。',
        'eastmoney',
        400,
      );
  }
}

function formatChinaEndDate(ms: number): string {
  const d = new Date(ms + 8 * 3_600_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

async function fetchEastmoneyRaw(
  secid: string,
  klt: string,
  limit: number,
  endDate = '20500101',
  signal?: AbortSignal,
): Promise<EastmoneyKlineResponse> {
  const qs = new URLSearchParams({
    secid,
    klt,
    fqt: '1', // 前复权 (forward-adjusted) — avoids dividend/split gaps distorting EMA/RSI/swings
    lmt: String(Math.min(1000, Math.max(limit, 1))),
    end: endDate,
    fields1: 'f1,f2,f3,f4,f5,f6',
    fields2: 'f51,f52,f53,f54,f55,f56,f57,f58',
  });
  const path = `/api/qt/stock/kline/get?${qs.toString()}`;
  const res = await fetchWithRetry(
    `https://push2his.eastmoney.com${path}`,
    { headers: EM_HEADERS },
    {
      attempts: 3,
      timeoutMs: 6000,
      fallbackUrls: [
        `https://82.push2his.eastmoney.com${path}`,
        `https://17.push2his.eastmoney.com${path}`,
      ],
      signal,
    },
  );
  if (res.status === 429) {
    throw new MarketProviderError('RATE_LIMITED', '东方财富公开接口触发限流，请稍后重试或配置本地自定义 HTTP 桥接。', 'eastmoney', 429);
  }
  if (!res.ok) {
    throw new MarketProviderError('UPSTREAM_ERROR', `东方财富行情接口异常 (HTTP ${res.status})`, 'eastmoney', 502);
  }
  return (await res.json()) as EastmoneyKlineResponse;
}

export const eastmoneyAdapter: MarketAdapter = {
  capabilities: {
    providerId: 'eastmoney',
    market: 'cn_a_share',
    supportedTimeframes: ['15m', '1h', '1d'],
    realtimeMode: 'poll',
  },

  async fetchKlines({ symbol, timeframe, limit, endTime, signal }: FetchKlinesParams): Promise<Candle[]> {
    const klt = kltForTimeframe(timeframe);
    let secid: string;
    try {
      secid = mapAShareSecid(symbol).secid;
    } catch {
      throw new MarketProviderError('INVALID_SYMBOL', `无效 A 股 6 位代码：${symbol}`, 'eastmoney', 400);
    }

    const endDate = endTime ? formatChinaEndDate(endTime) : '20500101';
    const json = await fetchEastmoneyRaw(secid, klt, limit, endDate, signal);
    const rawRows = json.data?.klines ?? [];
    let candles = parseEastmoneyKlines(rawRows);
    if (endTime) {
      candles = candles.filter((c) => c.timestamp <= endTime);
    }
    if (candles.length === 0) {
      throw new MarketProviderError('EMPTY_DATA', `未获取到 A 股 ${symbol} 的 K 线数据，请确认 6 位代码是否正确。`, 'eastmoney', 404);
    }
    return candles.slice(-limit);
  },

  async fetchTicker({ symbol, signal }): Promise<TickerSnapshot> {
    let secid: string;
    try {
      secid = mapAShareSecid(symbol).secid;
    } catch {
      throw new MarketProviderError('INVALID_SYMBOL', `无效 A 股 6 位代码：${symbol}`, 'eastmoney', 400);
    }

    const json = await fetchEastmoneyRaw(secid, '101', 5, '20500101', signal);
    const candles = parseEastmoneyKlines(json.data?.klines ?? []);
    const last = candles.at(-1);
    const prev = candles.at(-2);
    if (!last) {
      throw new MarketProviderError('EMPTY_DATA', `未获取到 A 股 ${symbol} 行情快照`, 'eastmoney', 404);
    }
    const pct = prev && prev.close > 0 ? ((last.close - prev.close) / prev.close) * 100 : null;

    // Determine whether CN A-share market is currently in trading hours (Mon-Fri 09:30-11:30, 13:00-15:00 UTC+8)
    const nowCn = new Date(Date.now() + 8 * 3_600_000);
    const dow = nowCn.getUTCDay();
    const mins = nowCn.getUTCHours() * 60 + nowCn.getUTCMinutes();
    const isOpen =
      dow >= 1 && dow <= 5 && ((mins >= 9 * 60 + 30 && mins <= 11 * 60 + 30) || (mins >= 13 * 60 && mins <= 15 * 60));

    return {
      lastPrice: last.close,
      priceChangePercent: pct !== null ? Number(pct.toFixed(2)) : null,
      displayName: json.data?.name,
      marketState: isOpen ? 'open' : 'closed',
    };
  },
};
