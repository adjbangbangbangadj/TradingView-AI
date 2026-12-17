import type { Candle } from '../types';

export interface SwingPoint {
  type: 'high' | 'low';
  price: number;
  timestamp: number;
  index: number;
}

/**
 * Fractal swing detection: a bar is a swing high if its high is strictly greater than
 * the highs of `lookback` bars on each side (ties on the left allowed, strict on the right).
 * The most recent `lookback` bars can never be confirmed swings.
 */
export function detectSwings(candles: readonly Candle[], lookback = 3): SwingPoint[] {
  const out: SwingPoint[] = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    const c = candles[i]!;
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= lookback; j++) {
      const l = candles[i - j]!;
      const r = candles[i + j]!;
      if (l.high > c.high || r.high >= c.high) isHigh = false;
      if (l.low < c.low || r.low <= c.low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) out.push({ type: 'high', price: c.high, timestamp: c.timestamp, index: i });
    if (isLow) out.push({ type: 'low', price: c.low, timestamp: c.timestamp, index: i });
  }
  return out;
}

/** Most recent `n` swing highs and lows (chronological order). */
export function recentSwings(candles: readonly Candle[], n = 3, lookback = 3) {
  const all = detectSwings(candles, lookback);
  return {
    highs: all.filter((s) => s.type === 'high').slice(-n),
    lows: all.filter((s) => s.type === 'low').slice(-n),
  };
}
