import { candlesToCsv, fmt, priceDecimals } from '../ai/contextSerializer';
import { atr, ema, recentSwings, rsi, type SwingPoint } from '../indicators';
import type { Candle, MarketType, ProviderId, Timeframe } from '../types';

export type TrendBias = '偏多' | '偏空' | '震荡';
export type MtfAlignment = '多头共振' | '空头共振' | '周期分歧';

export const MTF_AUX_BARS = 12;

export interface TimeframeDigest {
  timeframe: Timeframe;
  ok: boolean;
  error?: string;
  bias: TrendBias;
  currentPrice: number | null;
  ema20: number | null;
  ema50: number | null;
  rsi14: number | null;
  atr14: number | null;
  swingHighs: SwingPoint[];
  swingLows: SwingPoint[];
  recentCsv: string;
}

export interface MtfSnapshot {
  key: string;
  market: MarketType;
  symbol: string;
  provider: ProviderId;
  fetchedAt: number;
  timeframes: readonly Timeframe[];
  digests: TimeframeDigest[];
  alignment: MtfAlignment;
}

/**
 * Market-aware MTF timeframe combination:
 * - Crypto & US Stocks: 1d + 4h + 15m
 * - CN A-Shares: 1d + 1h + 15m (never 4h)
 */
export function getMtfTimeframes(market: MarketType): readonly Timeframe[] {
  return market === 'cn_a_share' ? ['1d', '1h', '15m'] : ['1d', '4h', '15m'];
}

/**
 * Deterministic trend bias from EMA20 vs EMA50, close position, and recent swing structure.
 */
export function computeTrendBias(
  candles: readonly Candle[],
  ema20: number | null,
  ema50: number | null,
  swingHighs: readonly SwingPoint[],
  swingLows: readonly SwingPoint[],
): TrendBias {
  const close = candles.at(-1)?.close;
  if (close === undefined || ema20 === null || ema50 === null) return '震荡';

  let score = 0;
  const emaGapPct = (ema20 - ema50) / Math.max(1e-9, ema50);
  if (emaGapPct > 0.002) score += 2;
  else if (emaGapPct < -0.002) score -= 2;

  if (close > ema20 && close > ema50) score += 1;
  else if (close < ema20 && close < ema50) score -= 1;

  if (swingLows.length >= 2) {
    const prevLow = swingLows.at(-2)!.price;
    const lastLow = swingLows.at(-1)!.price;
    if (lastLow > prevLow) score += 1;
    else if (lastLow < prevLow) score -= 1;
  }
  if (swingHighs.length >= 2) {
    const prevHigh = swingHighs.at(-2)!.price;
    const lastHigh = swingHighs.at(-1)!.price;
    if (lastHigh > prevHigh) score += 1;
    else if (lastHigh < prevHigh) score -= 1;
  }

  if (score >= 2) return '偏多';
  if (score <= -2) return '偏空';
  return '震荡';
}

export function buildTimeframeDigest(timeframe: Timeframe, candles: readonly Candle[]): TimeframeDigest {
  if (candles.length === 0) {
    return {
      timeframe,
      ok: false,
      error: '暂无数据',
      bias: '震荡',
      currentPrice: null,
      ema20: null,
      ema50: null,
      rsi14: null,
      atr14: null,
      swingHighs: [],
      swingLows: [],
      recentCsv: '',
    };
  }

  const closes = candles.map((c) => c.close);
  const ema20 = ema(closes, 20).at(-1) ?? null;
  const ema50 = ema(closes, 50).at(-1) ?? null;
  const rsi14 = rsi(closes, 14).at(-1) ?? null;
  const atr14 = atr(candles, 14).at(-1) ?? null;
  const { highs, lows } = recentSwings(candles, 2, 3);
  const bias = computeTrendBias(candles, ema20, ema50, highs, lows);

  return {
    timeframe,
    ok: true,
    bias,
    currentPrice: candles.at(-1)!.close,
    ema20,
    ema50,
    rsi14,
    atr14,
    swingHighs: highs,
    swingLows: lows,
    recentCsv: candlesToCsv(candles, MTF_AUX_BARS),
  };
}

export function computeMtfAlignment(digests: readonly TimeframeDigest[]): MtfAlignment {
  const valid = digests.filter((d) => d.ok);
  if (valid.length === 0) return '周期分歧';
  if (valid.every((d) => d.bias === '偏多')) return '多头共振';
  if (valid.every((d) => d.bias === '偏空')) return '空头共振';
  return '周期分歧';
}

/**
 * Concurrency-safe MTF fetcher with per-key in-flight deduplication and active-timeframe reuse.
 */
export interface FetchMtfOptions {
  market: MarketType;
  symbol: string;
  provider: ProviderId;
  activeTimeframe: Timeframe;
  activeCandles?: readonly Candle[];
  fetchKlines: (tf: Timeframe) => Promise<Candle[]>;
  now?: number;
}

const inFlight = new Map<string, Promise<MtfSnapshot>>();

export function mtfCacheKey(market: MarketType, symbol: string, provider: ProviderId): string {
  return `${market}:${symbol.toUpperCase()}:${provider}`;
}

export function fetchMtfSnapshot(opts: FetchMtfOptions): Promise<MtfSnapshot> {
  const key = mtfCacheKey(opts.market, opts.symbol, opts.provider);
  const existing = inFlight.get(key);
  if (existing) return existing;

  const timeframes = getMtfTimeframes(opts.market);
  const job = (async (): Promise<MtfSnapshot> => {
    const settled = await Promise.allSettled(
      timeframes.map(async (tf): Promise<TimeframeDigest> => {
        if (tf === opts.activeTimeframe && opts.activeCandles && opts.activeCandles.length >= 60) {
          return buildTimeframeDigest(tf, opts.activeCandles);
        }
        const bars = await opts.fetchKlines(tf);
        return buildTimeframeDigest(tf, bars);
      }),
    );

    const digests: TimeframeDigest[] = settled.map((res, idx) => {
      const tf = timeframes[idx]!;
      if (res.status === 'fulfilled') return res.value;
      return {
        timeframe: tf,
        ok: false,
        error: (res.reason as Error)?.message ?? '拉取失败',
        bias: '震荡',
        currentPrice: null,
        ema20: null,
        ema50: null,
        rsi14: null,
        atr14: null,
        swingHighs: [],
        swingLows: [],
        recentCsv: '',
      };
    });

    return {
      key,
      market: opts.market,
      symbol: opts.symbol,
      provider: opts.provider,
      fetchedAt: opts.now ?? Date.now(),
      timeframes,
      digests,
      alignment: computeMtfAlignment(digests),
    };
  })().finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, job);
  return job;
}

/**
 * Token-safe serialization of MTF digests:
 * - Never repeats 150-bar CSV; active timeframe only outputs bias/summary line.
 * - Auxiliary timeframes output deterministic bias, latest indicators, 2 swing highs/lows, and <=12 compact candles.
 */
export function serializeMtfDigest(snapshot: MtfSnapshot, activeTimeframe: Timeframe): string {
  const lines: string[] = [
    `## MULTI-TIMEFRAME RESONANCE DIGEST (market=${snapshot.market} symbol=${snapshot.symbol} alignment=${snapshot.alignment})`,
    `timeframes=${snapshot.timeframes.join('/')}`,
  ];

  for (const d of snapshot.digests) {
    if (!d.ok) {
      lines.push(`### [${d.timeframe}] unavailable (${d.error ?? 'fetch failed'})`);
      continue;
    }
    const pd = priceDecimals(d.currentPrice ?? 1);
    const p = (n: number | null) => fmt(n, pd);
    const sw = (s: SwingPoint) => `${p(s.price)}@${Math.floor(s.timestamp / 1000)}`;
    const isMain = d.timeframe === activeTimeframe;
    lines.push(
      `### [${d.timeframe}${isMain ? ' · ACTIVE' : ' · AUX'}] bias=${d.bias} close=${p(d.currentPrice)} EMA20=${p(d.ema20)} EMA50=${p(d.ema50)} RSI14=${fmt(d.rsi14, 2)} ATR14=${p(d.atr14)}`,
    );
    lines.push(
      `swingHighs=${d.swingHighs.map(sw).join(' ') || 'none'} | swingLows=${d.swingLows.map(sw).join(' ') || 'none'}`,
    );
    if (!isMain && d.recentCsv) {
      lines.push(`recent_${MTF_AUX_BARS}_bars:\n${d.recentCsv}`);
    }
  }

  return lines.join('\n');
}
