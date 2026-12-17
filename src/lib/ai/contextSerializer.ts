import { ema, rsi, atr, recentSwings, type SwingPoint } from '../indicators';
import type { Candle, MarketType, ProviderId, SymbolId, Timeframe } from '../types';

export interface OverlaySummary {
  id: string;
  kind: 'hline' | 'range';
  source: 'ai' | 'user';
  label?: string;
  price?: number;
  startPrice?: number;
  endPrice?: number;
}

export interface ChartContext {
  market?: MarketType;
  providerId?: ProviderId;
  symbol: SymbolId;
  displayName?: string;
  timeframe: Timeframe;
  currentPrice: number;
  priceChange24hPct: number | null;
  timestampUtc: string;
  indicators: { ema20: (number | null)[]; ema50: (number | null)[]; rsi14: (number | null)[]; atr14: (number | null)[] };
  swings: { highs: SwingPoint[]; lows: SwingPoint[] };
  overlays: OverlaySummary[];
  barCount: number;
  ohlcvCsv: string;
}

export const MAX_CONTEXT_BARS = 150;

/** Compact number formatting: up to `decimals` decimals, trailing zeros trimmed. */
export function fmt(n: number | null | undefined, decimals = 8): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'NA';
  const s = n.toFixed(decimals);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** Pick decimals appropriate for the price magnitude. */
export function priceDecimals(price: number): number {
  if (price >= 1000) return 2;
  if (price >= 10) return 3;
  if (price >= 1) return 4;
  return 6;
}

export function candlesToCsv(candles: readonly Candle[], maxBars = MAX_CONTEXT_BARS): string {
  const bars = candles.slice(-maxBars);
  const pd = priceDecimals(bars.at(-1)?.close ?? 1);
  const lines = ['t,o,h,l,c,v'];
  for (const c of bars) {
    lines.push(
      [Math.floor(c.timestamp / 1000), fmt(c.open, pd), fmt(c.high, pd), fmt(c.low, pd), fmt(c.close, pd), fmt(c.volume, 2)].join(','),
    );
  }
  return lines.join('\n');
}

const last3 = (s: (number | null)[]) => s.slice(-3);

export function buildChartContext(
  input: {
    market?: MarketType;
    providerId?: ProviderId;
    symbol: SymbolId;
    displayName?: string;
    timeframe: Timeframe;
    candles: readonly Candle[];
    overlays: OverlaySummary[];
    priceChange24hPct: number | null;
    now?: Date;
  },
  maxBars = MAX_CONTEXT_BARS,
): ChartContext {
  const { candles } = input;
  const closes = candles.map((c) => c.close);
  const last = candles.at(-1);
  return {
    market: input.market,
    providerId: input.providerId,
    symbol: input.symbol,
    displayName: input.displayName,
    timeframe: input.timeframe,
    currentPrice: last?.close ?? NaN,
    priceChange24hPct: input.priceChange24hPct,
    timestampUtc: (input.now ?? new Date(last?.timestamp ?? Date.now())).toISOString(),
    indicators: {
      ema20: last3(ema(closes, 20)),
      ema50: last3(ema(closes, 50)),
      rsi14: last3(rsi(closes, 14)),
      atr14: last3(atr(candles, 14)),
    },
    swings: recentSwings(candles, 3, 3),
    overlays: input.overlays,
    barCount: Math.min(candles.length, maxBars),
    ohlcvCsv: candlesToCsv(candles, maxBars),
  };
}

/** Deterministic, compact text block injected into the system prompt. */
export function serializeContext(ctx: ChartContext): string {
  const pd = priceDecimals(ctx.currentPrice);
  const p = (n: number | null | undefined) => fmt(n, pd);
  const sw = (s: SwingPoint) => `${p(s.price)}@${Math.floor(s.timestamp / 1000)}`;
  const ov =
    ctx.overlays.length === 0
      ? 'none'
      : ctx.overlays
          .map((o) =>
            o.kind === 'hline'
              ? `[${o.source}] hline ${p(o.price)} "${o.label ?? ''}"`
              : `[${o.source}] range ${p(o.startPrice)}-${p(o.endPrice)} "${o.label ?? ''}"`,
          )
          .join('; ');
  const headerPrefix = [
    ctx.market ? `market=${ctx.market}` : '',
    ctx.providerId ? `provider=${ctx.providerId}` : '',
    `symbol=${ctx.symbol}${ctx.displayName ? `(${ctx.displayName})` : ''}`,
    `timeframe=${ctx.timeframe}`,
  ]
    .filter(Boolean)
    .join(' ');
  return [
    '## CHART CONTEXT (deterministic, precomputed — do not recompute)',
    `${headerPrefix} currentPrice=${p(ctx.currentPrice)} change24h=${ctx.priceChange24hPct === null ? 'NA' : fmt(ctx.priceChange24hPct, 2) + '%'} timeUtc=${ctx.timestampUtc}`,
    '### Indicators (last 3 bars, oldest→newest)',
    `EMA20=${ctx.indicators.ema20.map(p).join(',')}`,
    `EMA50=${ctx.indicators.ema50.map(p).join(',')}`,
    `RSI14=${ctx.indicators.rsi14.map((v) => fmt(v, 2)).join(',')}`,
    `ATR14=${ctx.indicators.atr14.map(p).join(',')}`,
    '### Swing structure (price@unixSec)',
    `swingHighs=${ctx.swings.highs.map(sw).join(' ') || 'none'}`,
    `swingLows=${ctx.swings.lows.map(sw).join(' ') || 'none'}`,
    `### Existing overlays: ${ov}`,
    `### OHLCV (latest ${ctx.barCount} bars, t=unix seconds)`,
    ctx.ohlcvCsv,
  ].join('\n');
}
