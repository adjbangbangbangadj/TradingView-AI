import { getLocalClock } from './stream/sessions';
import type { TickStreamEvent } from './stream/types';
import { TIMEFRAME_MS, type Candle, type MarketType, type Timeframe } from '../types';

const CN_TZ = 'Asia/Shanghai';
const US_TZ = 'America/New_York';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Convert a local YYYY-MM-DD HH:mm in China (UTC+8, no DST) into UTC ms.
 */
function chinaLocalToUtcMs(year: number, month: number, day: number, hour: number, minute: number): number {
  return Date.parse(`${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:00+08:00`);
}

/**
 * Convert a local YYYY-MM-DD HH:mm in America/New_York (DST-aware) into UTC ms.
 */
function nyLocalToUtcMs(year: number, month: number, day: number, hour: number, minute: number): number {
  // Start with UTC guess and adjust once using actual NY offset at that instant
  const guess = Date.UTC(year, month - 1, day, hour + 5, minute);
  const actual = getLocalClock(guess, US_TZ);
  const diffMins = (actual.hour - hour) * 60 + (actual.minute - minute);
  return guess - diffMins * 60_000;
}

function chinaDayKey(tsMs: number): string {
  const c = getLocalClock(tsMs, CN_TZ);
  return `${c.year}-${pad2(c.month)}-${pad2(c.day)}`;
}

/**
 * Align a UTC ms timestamp to the EXACT historical bar timestamp convention used by
 * each market's historical REST adapter so live ticks never create duplicate offset candles:
 *
 * - Crypto (Binance / OKX): UTC open time (floor to interval).
 * - A-Shares (Eastmoney push2his):
 *     - 1d: YYYY-MM-DDT00:00:00+08:00
 *     - 15m: bar CLOSE time in Asia/Shanghai (09:45..11:30, 13:15..15:00)
 *     - 1h: bar CLOSE time in Asia/Shanghai (10:30, 11:30, 14:00, 15:00)
 * - US Stocks (Yahoo Finance v8/chart):
 *     - 15m: 15-minute open time (exact 900s boundary matches 09:30, 09:45, ... NY)
 *     - 1h: NY session :30 open time (09:30, 10:30, ..., 15:30 NY)
 *     - 4h: NY session 4h open bucket (09:30, 13:30 NY — matches aggregateTradingDayCandles)
 *     - 1d: 09:30 America/New_York open time
 */
export function alignCandleTimestamp(
  market: MarketType,
  timeframe: Timeframe,
  timestampMs: number,
): number {
  if (market === 'crypto') {
    const span = TIMEFRAME_MS[timeframe];
    return Math.floor(timestampMs / span) * span;
  }

  if (market === 'commodity' || market === 'index_futures') {
    if (market === 'commodity' && timeframe === '1d') {
      // The source labels a session by its trading date, even after Beijing midnight.
      const ny = getLocalClock(timestampMs, US_TZ);
      const day = ny.day + (ny.hour >= 18 ? 1 : 0);
      return Date.UTC(ny.year, ny.month - 1, day) - 8 * 3600_000;
    }
    if (timeframe === '1d') {
      const c = getLocalClock(timestampMs, CN_TZ);
      return chinaLocalToUtcMs(c.year, c.month, c.day, 0, 0);
    }
    const span = TIMEFRAME_MS[timeframe];
    return Math.floor(timestampMs / span) * span;
  }

  if (market === 'cn_a_share') {
    const c = getLocalClock(timestampMs, CN_TZ);
    if (timeframe === '1d') {
      return chinaLocalToUtcMs(c.year, c.month, c.day, 0, 0);
    }

    const mins = c.hour * 60 + c.minute;
    if (timeframe === '1h') {
      if (mins <= 10 * 60 + 30) return chinaLocalToUtcMs(c.year, c.month, c.day, 10, 30);
      if (mins < 13 * 60) return chinaLocalToUtcMs(c.year, c.month, c.day, 11, 30);
      if (mins <= 14 * 60) return chinaLocalToUtcMs(c.year, c.month, c.day, 14, 0);
      return chinaLocalToUtcMs(c.year, c.month, c.day, 15, 0);
    }

    // Intraday minute buckets for Eastmoney A-Share (bar CLOSE time in Asia/Shanghai):
    // 1m/2m/3m/5m/15m/30m all align cleanly to 09:30..11:30 (AM) and 13:00..15:00 (PM)
    const bucketMins =
      timeframe === '1m'
        ? 1
        : timeframe === '2m'
          ? 2
          : timeframe === '3m'
            ? 3
            : timeframe === '5m'
              ? 5
              : timeframe === '30m'
                ? 30
                : 15;

    if (mins < 12 * 60) {
      const clamped = Math.max(9 * 60 + 31, Math.min(11 * 60 + 30, mins));
      const offset = clamped - (9 * 60 + 30);
      const bucketEnd = 9 * 60 + 30 + Math.ceil(offset / bucketMins) * bucketMins;
      const finalEnd = Math.max(9 * 60 + 30 + bucketMins, Math.min(11 * 60 + 30, bucketEnd));
      return chinaLocalToUtcMs(c.year, c.month, c.day, Math.floor(finalEnd / 60), finalEnd % 60);
    }

    const clampedPm = Math.max(13 * 60 + 1, Math.min(15 * 60, mins));
    const offsetPm = clampedPm - 13 * 60;
    const bucketEndPm = 13 * 60 + Math.ceil(offsetPm / bucketMins) * bucketMins;
    const finalEndPm = Math.max(13 * 60 + bucketMins, Math.min(15 * 60, bucketEndPm));
    return chinaLocalToUtcMs(c.year, c.month, c.day, Math.floor(finalEndPm / 60), finalEndPm % 60);
  }

  // us_stock (America/New_York open-time convention matching eastmoney_us, alpaca, and yahoo)
  if (
    timeframe === '1m' ||
    timeframe === '2m' ||
    timeframe === '3m' ||
    timeframe === '5m' ||
    timeframe === '15m' ||
    timeframe === '30m'
  ) {
    // 09:30 NY is divisible by 1, 2, 3, 5, 15, and 30 minutes, so UTC floor aligns exactly with NY session bars
    const span = TIMEFRAME_MS[timeframe];
    return Math.floor(timestampMs / span) * span;
  }

  const ny = getLocalClock(timestampMs, US_TZ);
  if (timeframe === '1d') {
    return nyLocalToUtcMs(ny.year, ny.month, ny.day, 9, 30);
  }

  const mins = ny.hour * 60 + ny.minute;
  if (timeframe === '1h') {
    // Regular bars open at :30 (09:30, 10:30, ..., 15:30)
    const offset = mins - (9 * 60 + 30);
    if (offset >= 0) {
      const slot = Math.floor(offset / 60);
      const startMins = 9 * 60 + 30 + slot * 60;
      return nyLocalToUtcMs(ny.year, ny.month, ny.day, Math.floor(startMins / 60), startMins % 60);
    }
    return Math.floor(timestampMs / TIMEFRAME_MS['1h']) * TIMEFRAME_MS['1h'];
  }

  // 4h US stock: 09:30 NY (bars 0..3) and 13:30 NY (bars 4..6)
  if (mins >= 13 * 60 + 30) {
    return nyLocalToUtcMs(ny.year, ny.month, ny.day, 13, 30);
  }
  return nyLocalToUtcMs(ny.year, ny.month, ny.day, 9, 30);
}

/**
 * Pure deterministic live candle synthesizer supporting all 3 volume semantics:
 * - bar_replace: direct exchange kline OHLCV alignment (Binance / OKX)
 * - tick_delta: trade tick delta accumulation (Finnhub / Alpaca)
 * - day_cumulative: day cumulative volume baseline diffing (Eastmoney SSE / Snapshot)
 */
export class LiveCandleAggregator {
  private readonly market: MarketType;
  private readonly timeframe: Timeframe;
  private currentCandle: Candle | null = null;
  private lastDayCumulativeVol: number | null = null;
  private lastDayKey: string | null = null;

  constructor(opts: { market: MarketType; timeframe: Timeframe; seedCandle: Candle | null }) {
    this.market = opts.market;
    this.timeframe = opts.timeframe;
    this.reset(opts.seedCandle);
  }

  reset(seedCandle: Candle | null): void {
    this.currentCandle = seedCandle ? { ...seedCandle } : null;
    this.lastDayCumulativeVol = null;
    this.lastDayKey = seedCandle ? chinaDayKey(seedCandle.timestamp) : null;
  }

  getCurrentCandle(): Candle | null {
    return this.currentCandle ? { ...this.currentCandle } : null;
  }

  applyTick(tick: TickStreamEvent): Candle | null {
    if (!Number.isFinite(tick.price) || tick.price <= 0 || !Number.isFinite(tick.timestamp)) {
      return null;
    }

    // MT5 bars are aligned to the broker's sessions, including H4 and D1.
    if (this.market === 'mt5' && (tick.volumeMode !== 'bar_replace' || !Number.isFinite(tick.barTimestamp))) {
      return null;
    }
    const bucketTs =
      typeof tick.barTimestamp === 'number' && Number.isFinite(tick.barTimestamp)
        ? tick.barTimestamp
        : alignCandleTimestamp(this.market, this.timeframe, tick.timestamp);

    // Ignore out-of-order / stale ticks belonging to an older closed bar
    if (this.currentCandle && bucketTs < this.currentCandle.timestamp) {
      return null;
    }

    // 1. Direct exchange kline replacement (Binance / OKX)
    if (tick.volumeMode === 'bar_replace') {
      const open = Number.isFinite(tick.barOpen) ? tick.barOpen! : this.currentCandle && bucketTs === this.currentCandle.timestamp ? this.currentCandle.open : tick.price;
      const high = Number.isFinite(tick.barHigh) ? Math.max(tick.barHigh!, tick.price) : tick.price;
      const low = Number.isFinite(tick.barLow) ? Math.min(tick.barLow!, tick.price) : tick.price;
      const volume = typeof tick.volume === 'number' && Number.isFinite(tick.volume) && tick.volume >= 0
        ? tick.volume
        : (this.currentCandle && bucketTs === this.currentCandle.timestamp ? this.currentCandle.volume : 0);

      this.currentCandle = {
        timestamp: bucketTs,
        open,
        high,
        low,
        close: tick.price,
        volume,
      };
      return { ...this.currentCandle };
    }

    // Compute volume delta for tick_delta or day_cumulative
    let volDelta = 0;
    let replaceDailyVol: number | null = null;

    if (tick.volumeMode === 'tick_delta') {
      volDelta =
        typeof tick.volume === 'number' && Number.isFinite(tick.volume) && tick.volume >= 0
          ? tick.volume
          : 0;
    } else if (tick.volumeMode === 'day_cumulative') {
      const curDayVol =
        typeof tick.volume === 'number' && Number.isFinite(tick.volume) && tick.volume >= 0
          ? tick.volume
          : null;
      const dayKey = chinaDayKey(tick.timestamp);
      if (curDayVol !== null) {
        if (this.lastDayKey !== dayKey) {
          // New trading day: reset cumulative baseline
          this.lastDayKey = dayKey;
          this.lastDayCumulativeVol = curDayVol;
          volDelta = 0;
        } else if (this.lastDayCumulativeVol === null) {
          // First live snapshot on an already-seeded intraday bar: establish baseline without blowing up volume
          this.lastDayCumulativeVol = curDayVol;
          volDelta = 0;
        } else {
          volDelta = Math.max(0, curDayVol - this.lastDayCumulativeVol);
          this.lastDayCumulativeVol = Math.max(this.lastDayCumulativeVol, curDayVol);
        }
        if (this.timeframe === '1d') {
          replaceDailyVol = curDayVol;
        }
      }
    }

    // Merge into active candle if same bucket
    if (this.currentCandle && bucketTs === this.currentCandle.timestamp) {
      const nextVol =
        replaceDailyVol !== null
          ? replaceDailyVol
          : Number((this.currentCandle.volume + volDelta).toFixed(6));
      this.currentCandle = {
        timestamp: this.currentCandle.timestamp,
        open: this.currentCandle.open,
        high: Math.max(this.currentCandle.high, tick.price),
        low: Math.min(this.currentCandle.low, tick.price),
        close: tick.price,
        volume: nextVol,
      };
      return { ...this.currentCandle };
    }

    // Rolled over into a brand-new bar
    this.currentCandle = {
      timestamp: bucketTs,
      open: tick.price,
      high: tick.price,
      low: tick.price,
      close: tick.price,
      volume: replaceDailyVol !== null ? replaceDailyVol : volDelta,
    };
    return { ...this.currentCandle };
  }
}
