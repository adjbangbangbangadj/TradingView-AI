import { MarketProviderError, type FetchKlinesParams, type MarketAdapter, type TickerSnapshot } from '../adapter';
import { resampleFixedMinutes } from '../aggregate';
import { mapAShareSecid } from '../catalog';
import { fetchWithRetry } from '../fetchWithRetry';
import { TIMEFRAMES, type Candle, type Timeframe } from '../../types';

const EM_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://quote.eastmoney.com/',
  Connection: 'close',
};

const QQ_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://gu.qq.com/',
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

interface TencentKlineResponse {
  code?: number;
  data?: Record<
    string,
    {
      qfqday?: unknown[][];
      day?: unknown[][];
      m60?: unknown[][];
      m15?: unknown[][];
      qt?: Record<string, string[]>;
    }
  >;
}

/**
 * Parse China-local datetime string ("2026-01-05", "2026-01-05 10:30", or "202612171500") into UTC ms.
 */
export function parseChinaDateToUtcMs(dateStr: string): number {
  const s = dateStr.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return Date.parse(`${s}T00:00:00+08:00`);
  }
  const compact = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(s);
  if (compact) {
    return Date.parse(`${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5]}:00+08:00`);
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

/**
 * Parse Tencent Finance kline array rows: [time, open, close, high, low, volume, ...]
 * Uses the exact same Asia/Shanghai bar-close timestamp convention as Eastmoney.
 */
export function parseTencentKlines(rows: readonly unknown[][]): Candle[] {
  const out: Candle[] = [];
  for (const p of rows) {
    if (!Array.isArray(p) || p.length < 6) continue;
    const timestamp = parseChinaDateToUtcMs(String(p[0] ?? ''));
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

function toTencentSymbol(symbol: string): string {
  const mapped = mapAShareSecid(symbol);
  const code = mapped.secid.split('.')[1]!;
  return `${mapped.exchange.toLowerCase()}${code}`;
}

async function fetchTencentKlines(
  qqSymbol: string,
  timeframe: Timeframe,
  limit: number,
  signal?: AbortSignal,
): Promise<{ candles: Candle[]; displayName?: string; qtPrice?: number; qtPct?: number | null }> {
  const count = Math.min(640, Math.max(limit, 5));
  const url =
    timeframe === '1d'
      ? `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${encodeURIComponent(qqSymbol)},day,,,${count},qfq`
      : `https://ifzq.gtimg.cn/appstock/app/kline/mkline?param=${encodeURIComponent(qqSymbol)},${timeframe === '15m' ? 'm15' : 'm60'},,${count}`;

  const res = await fetchWithRetry(
    url,
    { headers: QQ_HEADERS },
    { attempts: 2, timeoutMs: 5000, signal },
  );
  if (!res.ok) {
    throw new MarketProviderError('UPSTREAM_ERROR', `腾讯财经备用接口异常 (HTTP ${res.status})`, 'eastmoney', 502);
  }
  const json = (await res.json()) as TencentKlineResponse;
  const entry = json.data?.[qqSymbol];
  if (!entry) {
    return { candles: [] };
  }
  const rawRows =
    timeframe === '1d'
      ? (entry.qfqday ?? entry.day ?? [])
      : timeframe === '15m'
        ? (entry.m15 ?? [])
        : (entry.m60 ?? []);
  const qt = entry.qt?.[qqSymbol];
  const displayName = qt?.[1]?.trim() || undefined;
  const qtPrice = qt?.[3] !== undefined && Number.isFinite(Number(qt[3])) ? Number(qt[3]) : undefined;
  const qtPct = qt?.[32] !== undefined && Number.isFinite(Number(qt[32])) ? Number(qt[32]) : null;
  return { candles: parseTencentKlines(rawRows), displayName, qtPrice, qtPct };
}

function kltForTimeframe(tf: Timeframe): string {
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
      return '60';
    case '1d':
      return '101';
    case '4h':
      throw new MarketProviderError(
        'UNSUPPORTED_TIMEFRAME',
        'A 股每个交易日仅 4 小时，不支持 4h 周期，请使用 1m–1h 或 1d。',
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
      attempts: 2,
      timeoutMs: 3500,
      fallbackUrls: [`https://82.push2his.eastmoney.com${path}`],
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

function isCnMarketOpen(): boolean {
  const nowCn = new Date(Date.now() + 8 * 3_600_000);
  const dow = nowCn.getUTCDay();
  const mins = nowCn.getUTCHours() * 60 + nowCn.getUTCMinutes();
  return (
    dow >= 1 &&
    dow <= 5 &&
    ((mins >= 9 * 60 + 30 && mins <= 11 * 60 + 30) || (mins >= 13 * 60 && mins <= 15 * 60))
  );
}

export const eastmoneyAdapter: MarketAdapter = {
  capabilities: {
    providerId: 'eastmoney',
    market: 'cn_a_share',
    supportedTimeframes: TIMEFRAMES.filter((tf) => tf !== '4h'),
    realtimeMode: 'poll',
  },

  async fetchKlines({ symbol, timeframe, limit, endTime, signal }: FetchKlinesParams): Promise<Candle[]> {
    const klt = kltForTimeframe(timeframe);
    let secid: string;
    let qqSymbol: string;
    try {
      secid = mapAShareSecid(symbol).secid;
      qqSymbol = toTencentSymbol(symbol);
    } catch {
      throw new MarketProviderError('INVALID_SYMBOL', `无效 A 股 6 位代码：${symbol}`, 'eastmoney', 400);
    }

    const endDate = endTime ? formatChinaEndDate(endTime) : '20500101';
    const upstreamLimit =
      timeframe === '2m'
        ? Math.min(1000, limit * 2 + 10)
        : timeframe === '3m'
          ? Math.min(1000, limit * 3 + 10)
          : limit;
    let candles: Candle[] = [];
    try {
      const json = await fetchEastmoneyRaw(secid, klt, upstreamLimit, endDate, signal);
      candles = parseEastmoneyKlines(json.data?.klines ?? []);
      if (timeframe === '2m' || timeframe === '3m') {
        // Convert Eastmoney 1m close timestamps to 1m open before resampling back to CN bar-close timestamps
        const open1m = candles.map((c) => ({ ...c, timestamp: c.timestamp - 60_000 }));
        candles = resampleFixedMinutes(open1m, timeframe === '2m' ? 2 : 3, 'cn_session');
      }
    } catch (emErr) {
      if (signal?.aborted) throw emErr;
      // Seamless fallback to Tencent Finance when Eastmoney drops TCP sockets (UND_ERR_SOCKET / ECONNRESET)
      const fallbackTf: Timeframe = timeframe === '1d' || timeframe === '1h' ? timeframe : '15m';
      const fallback = await fetchTencentKlines(qqSymbol, fallbackTf, limit, signal);
      candles = fallback.candles;
    }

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
    let qqSymbol: string;
    try {
      secid = mapAShareSecid(symbol).secid;
      qqSymbol = toTencentSymbol(symbol);
    } catch {
      throw new MarketProviderError('INVALID_SYMBOL', `无效 A 股 6 位代码：${symbol}`, 'eastmoney', 400);
    }

    const marketState = isCnMarketOpen() ? 'open' : 'closed';

    try {
      const json = await fetchEastmoneyRaw(secid, '101', 5, '20500101', signal);
      const candles = parseEastmoneyKlines(json.data?.klines ?? []);
      const last = candles.at(-1);
      const prev = candles.at(-2);
      if (last) {
        const pct = prev && prev.close > 0 ? ((last.close - prev.close) / prev.close) * 100 : null;
        return {
          lastPrice: last.close,
          priceChangePercent: pct !== null ? Number(pct.toFixed(2)) : null,
          displayName: json.data?.name,
          marketState,
        };
      }
    } catch (emErr) {
      if (signal?.aborted) throw emErr;
    }

    // Fallback to Tencent Finance quote + daily qfq snapshot
    const fallback = await fetchTencentKlines(qqSymbol, '1d', 5, signal);
    const last = fallback.candles.at(-1);
    const prev = fallback.candles.at(-2);
    const lastPrice = fallback.qtPrice ?? last?.close;
    if (lastPrice === undefined || !Number.isFinite(lastPrice)) {
      throw new MarketProviderError('EMPTY_DATA', `未获取到 A 股 ${symbol} 行情快照`, 'eastmoney', 404);
    }
    const pct =
      fallback.qtPct !== null && fallback.qtPct !== undefined
        ? fallback.qtPct
        : prev && prev.close > 0
          ? Number((((lastPrice - prev.close) / prev.close) * 100).toFixed(2))
          : null;

    return {
      lastPrice,
      priceChangePercent: pct,
      displayName: fallback.displayName,
      marketState,
    };
  },
};
