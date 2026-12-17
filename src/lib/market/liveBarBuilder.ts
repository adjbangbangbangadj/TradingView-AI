import { TIMEFRAME_MS, type Candle, type Timeframe } from '../types';

export interface TradeTick {
  price: number;
  volume: number;
  /** Trade timestamp in ms UTC */
  timestamp: number;
}

/**
 * Align a UTC ms timestamp down to the start of its timeframe bucket.
 */
export function alignBucketTimestamp(timestampMs: number, timeframe: Timeframe): number {
  const span = TIMEFRAME_MS[timeframe];
  return Math.floor(timestampMs / span) * span;
}

/**
 * Deterministically merge a live trade tick into the active candle, or open a new candle
 * when the tick crosses into the next timeframe bucket.
 * Returns null if the tick is invalid or older than the current candle.
 */
export function mergeTickIntoCandle(
  lastCandle: Candle | null,
  tick: TradeTick,
  timeframe: Timeframe,
): Candle | null {
  if (!Number.isFinite(tick.price) || tick.price <= 0 || !Number.isFinite(tick.timestamp)) {
    return null;
  }
  const vol = Number.isFinite(tick.volume) && tick.volume >= 0 ? tick.volume : 0;
  const span = TIMEFRAME_MS[timeframe];
  const bucketTs = alignBucketTimestamp(tick.timestamp, timeframe);

  if (!lastCandle) {
    return {
      timestamp: bucketTs,
      open: tick.price,
      high: tick.price,
      low: tick.price,
      close: tick.price,
      volume: vol,
    };
  }

  // Ignore stale ticks from earlier bars
  if (tick.timestamp < lastCandle.timestamp) {
    return null;
  }

  // Still inside the current bar's interval (also handles non-UTC-aligned exchange bars like 09:30 EST)
  if (tick.timestamp < lastCandle.timestamp + span) {
    return {
      timestamp: lastCandle.timestamp,
      open: lastCandle.open,
      high: Math.max(lastCandle.high, tick.price),
      low: Math.min(lastCandle.low, tick.price),
      close: tick.price,
      volume: Number((lastCandle.volume + vol).toFixed(6)),
    };
  }

  // Rolled over into a new bar
  return {
    timestamp: bucketTs,
    open: tick.price,
    high: tick.price,
    low: tick.price,
    close: tick.price,
    volume: vol,
  };
}
