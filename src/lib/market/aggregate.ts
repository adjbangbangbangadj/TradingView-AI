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

/**
 * Deterministically resample 1m open-timestamp candles into fixed N-minute buckets (e.g. 2m / 3m).
 * - 'utc': aligns to UTC epoch multiples of `bucketMinutes * 60_000`
 * - 'ny_session': aligns within each America/New_York trading day starting from 09:30 NY (regular) or natural minute boundary
 * - 'cn_session': aligns within each Asia/Shanghai trading day (does not merge across lunch break 11:30 -> 13:00)
 */
export function resampleFixedMinutes(
  candles1m: readonly Candle[],
  bucketMinutes: number,
  anchorMode: 'utc' | 'ny_session' | 'cn_session' = 'utc',
): Candle[] {
  if (bucketMinutes <= 1 || candles1m.length === 0) return [...candles1m];

  const spanMs = bucketMinutes * 60_000;
  const sorted = [...candles1m].sort((a, b) => a.timestamp - b.timestamp);

  const tz = anchorMode === 'ny_session' ? 'America/New_York' : anchorMode === 'cn_session' ? 'Asia/Shanghai' : null;
  const dtf = tz
    ? new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
    : null;

  const bucketFor = (ts: number): { key: string; ts: number } => {
    if (!dtf) {
      const b = Math.floor(ts / spanMs) * spanMs;
      return { key: String(b), ts: b };
    }
    const parts: Record<string, string> = {};
    for (const p of dtf.formatToParts(new Date(ts))) {
      if (p.type !== 'literal') parts[p.type] = p.value;
    }
    const dayKey = `${parts.year}-${parts.month}-${parts.day}`;
    const mins = Number(parts.hour) * 60 + Number(parts.minute);

    if (anchorMode === 'cn_session') {
      const half = mins < 12 * 60 ? 'AM' : 'PM';
      const anchor = half === 'AM' ? 9 * 60 + 30 : 13 * 60;
      const offset = Math.max(0, mins - anchor);
      const slot = Math.floor(offset / bucketMinutes);
      const startMins = anchor + slot * bucketMinutes;
      const bucketTs = Date.parse(
        `${dayKey}T${String(Math.floor(startMins / 60)).padStart(2, '0')}:${String(startMins % 60).padStart(2, '0')}:00+08:00`,
      );
      // Eastmoney A-share convention uses bar close time; preserve open->close delta cleanly by adding spanMs
      const closeTs = bucketTs + spanMs;
      return { key: `${dayKey}-${half}-${slot}`, ts: closeTs };
    }

    // ny_session: regular hours start at 09:30 NY; 09:30 is divisible by 2 and 3 and 5 and 15 and 30!
    // So Math.floor(ts / spanMs) * spanMs already aligns identically to 09:30, 09:32, 09:34 / 09:30, 09:33, 09:36!
    const b = Math.floor(ts / spanMs) * spanMs;
    return { key: `${dayKey}-${b}`, ts: b };
  };

  const out: Candle[] = [];
  let curKey = '';
  let current: Candle | null = null;

  for (const c of sorted) {
    const { key, ts } = bucketFor(c.timestamp);
    if (!current || key !== curKey) {
      if (current) out.push(current);
      curKey = key;
      current = { ...c, timestamp: ts };
    } else {
      current.high = Math.max(current.high, c.high);
      current.low = Math.min(current.low, c.low);
      current.close = c.close;
      current.volume = Number((current.volume + c.volume).toFixed(6));
    }
  }
  if (current) out.push(current);
  return out;
}
