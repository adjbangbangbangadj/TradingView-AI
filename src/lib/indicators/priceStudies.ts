export type StudyBar = { timestamp: number; high: number; low: number; close: number; volume?: number };
export type Gap = { from: number; to: number | null; low: number; high: number; up: boolean };

// Confirm the third candle only when a subsequent candle exists. A reverse
// scan tracks the nearest later wick that would completely fill each gap.
export function fairValueGaps(bars: readonly StudyBar[], lookback = 500): Gap[] {
  const gaps: Gap[] = [];
  const lows: number[] = [];
  const highs: number[] = [];
  for (let i = bars.length - 1; i >= Math.max(2, bars.length - lookback); --i) {
    const c = bars[i]!;
    const a = bars[i - 2]!;
    if (i < bars.length - 1 && (c.low > a.high || c.high < a.low)) {
      const up = c.low > a.high;
      const low = up ? a.high : c.high;
      const high = up ? c.low : a.low;
      const stack = up ? lows : highs;
      let l = 0, r = stack.length;
      while (l < r) {
        const mid = (l + r) >> 1;
        const wick = bars[stack[mid]!]!;
        if (up ? wick.low <= low : wick.high >= high) l = mid + 1;
        else r = mid;
      }
      gaps.push({ from: i, to: stack[l - 1] ?? null, low, high, up });
    }
    while (lows.length && bars[lows[lows.length - 1]!]!.low >= c.low) lows.pop();
    while (highs.length && bars[highs[highs.length - 1]!]!.high <= c.high) highs.pop();
    lows.push(i);
    highs.push(i);
  }
  return gaps;
}

export function volumeWeightedPrices(bars: readonly StudyBar[], offsetMinutes = 0, monthly = false) {
  let session = NaN, sum = 0, weight = 0;
  return bars.map(b => {
    const date = monthly ? new Date(b.timestamp + 8 * 3600000) : null;
    const day = date ? date.getUTCFullYear() * 12 + date.getUTCMonth()
      : Math.floor((b.timestamp + offsetMinutes * 60000) / 86400000);
    if (day !== session) {
      session = day;
      sum = 0;
      weight = 0;
    }
    const v = b.volume ?? 0;
    const typical = (b.high + b.low + b.close) / 3;
    if (Number.isFinite(v) && v > 0 && Number.isFinite(typical)) {
      weight += v;
      sum += typical * v;
    }
    return { day, value: weight ? sum / weight : null };
  });
}

export const TARGETS = [
  [-1, 'SL'], [0, '入场'], [1, '1R'], [1.618, 'TP1  1.618R'], [1.88, 'TP1max  1.88R'],
  [2, '2R'], [2.618, 'TP2  2.618R'], [2.88, 'TP2max  2.88R'], [3, '3R'],
] as const;

export function riskLevels(entry: number, stop: number) {
  if (![entry, stop].every(Number.isFinite) || entry === stop) return [];
  return TARGETS.map(([ratio, label]) => ({
    ratio, label, price: ratio === -1 ? stop : entry + (entry - stop) * ratio,
  }));
}
