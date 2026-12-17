import type { Candle } from '../types';

/**
 * Deterministically aggregate intraday candles (e.g. 1h) into N-bar buckets
 * within each calendar trading day in the specified IANA timezone (so overnight
 * gaps are never merged across different sessions).
 */
export function aggregateTradingDayCandles(
  candles: readonly Candle[],
  barsPerBucket = 4,
  timeZone = 'America/New_York',
): Candle[] {
  if (barsPerBucket <= 1 || candles.length === 0) return [...candles];

  const sorted = [...candles].sort((a, b) => a.timestamp - b.timestamp);
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  const out: Candle[] = [];
  let bucketDay = '';
  let bucketCount = 0;
  let current: Candle | null = null;

  const flush = () => {
    if (current) {
      out.push(current);
      current = null;
      bucketCount = 0;
    }
  };

  for (const c of sorted) {
    const day = fmt.format(new Date(c.timestamp));
    if (day !== bucketDay || bucketCount >= barsPerBucket) {
      flush();
      bucketDay = day;
      current = { ...c };
      bucketCount = 1;
    } else if (current) {
      current.high = Math.max(current.high, c.high);
      current.low = Math.min(current.low, c.low);
      current.close = c.close;
      current.volume = Number((current.volume + c.volume).toFixed(6));
      bucketCount += 1;
    }
  }
  flush();

  return out;
}
