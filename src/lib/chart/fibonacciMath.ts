/**
 * Pure, deterministic, DOM-free math engine for the Phase 1 Professional Drawing & Fibonacci Suite.
 * Shared identically by KLineChart custom overlays, userDrawing serialization, priceGuard, and AI tools.
 */

export type FibPresetId = 'classic' | 'price_action' | 'golden_zone';
export type MagnetMode = 'off' | 'weak' | 'strong';
export type PositionSide = 'long' | 'short';

export const FIB_PRESETS: Record<FibPresetId, readonly number[]> = {
  classic: [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618],
  price_action: [-0.5, -0.272, 0, 0.5, 0.618, 0.705, 0.786, 1],
  golden_zone: [0, 0.5, 0.618, 0.65, 1],
};

export const FIB_PRESET_LABELS: Record<FibPresetId, string> = {
  classic: '经典',
  price_action: '价格行为 OTE',
  golden_zone: '黄金区间',
};

export const DEFAULT_FIB_EXT_RATIOS: readonly number[] = [0, 0.382, 0.618, 1, 1.272, 1.618, 2.618];

export const ALL_FIB_RETRACEMENT_RATIOS: readonly number[] = [
  -0.5, -0.272, 0, 0.236, 0.382, 0.5, 0.618, 0.65, 0.705, 0.786, 1, 1.272, 1.618, 2.618,
];

export const ALL_FIB_EXT_RATIOS: readonly number[] = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2.618];

export const KEY_FIB_SUMMARY_RATIOS: ReadonlySet<number> = new Set([0, 0.382, 0.5, 0.618, 0.705, 0.786, 1, 1.272, 1.618, 2.618]);

export interface FibLevel {
  ratio: number;
  label: string;
  price: number;
}

export interface FibCalcResult {
  levels: FibLevel[];
  usedLogMode: boolean;
}

export function formatRatioLabel(ratio: number): string {
  if (!Number.isFinite(ratio)) return '0';
  return Number(ratio.toFixed(4)).toString();
}

/**
 * 2-point Fibonacci Retracement:
 * - P1 corresponds to ratio = 1, P2 corresponds to ratio = 0.
 * - When `reverse: true`, P1 and P2 are swapped before computing levels.
 * - Linear: price(r) = P2 + r * (P1 - P2)
 * - Log (`logMode: true` and P1 > 0 && P2 > 0; safely falls back to linear otherwise):
 *     price(r) = exp(ln(P2) + r * (ln(P1) - ln(P2)))
 */
export function computeFibRetracement(
  p1Price: number,
  p2Price: number,
  options?: {
    preset?: FibPresetId;
    ratios?: readonly number[];
    logMode?: boolean;
    reverse?: boolean;
  },
): FibCalcResult {
  const ratios =
    options?.ratios && options.ratios.length > 0
      ? options.ratios
      : FIB_PRESETS[options?.preset ?? 'classic'];

  if (!Number.isFinite(p1Price) || !Number.isFinite(p2Price)) {
    return { levels: [], usedLogMode: false };
  }

  const p1 = options?.reverse ? p2Price : p1Price;
  const p2 = options?.reverse ? p1Price : p2Price;
  const canUseLog = Boolean(options?.logMode) && p1 > 0 && p2 > 0;

  const levels: FibLevel[] = ratios
    .filter((r) => Number.isFinite(r))
    .map((ratio) => {
      const price = canUseLog
        ? Math.exp(Math.log(p2) + ratio * (Math.log(p1) - Math.log(p2)))
        : p2 + ratio * (p1 - p2);
      return { ratio, label: formatRatioLabel(ratio), price };
    })
    .filter((lvl) => Number.isFinite(lvl.price));

  return { levels, usedLogMode: canUseLog };
}

/**
 * 3-point Trend-Based Fibonacci Extension (A, B, C):
 * - Linear: price(r) = C + r * (B - A)
 * - Log (`logMode: true` and A > 0 && B > 0 && C > 0; safely falls back to linear otherwise):
 *     price(r) = C * (B / A) ^ r
 */
export function computeFibExtension(
  aPrice: number,
  bPrice: number,
  cPrice: number,
  options?: {
    ratios?: readonly number[];
    logMode?: boolean;
  },
): FibCalcResult {
  const ratios =
    options?.ratios && options.ratios.length > 0 ? options.ratios : DEFAULT_FIB_EXT_RATIOS;

  if (!Number.isFinite(aPrice) || !Number.isFinite(bPrice) || !Number.isFinite(cPrice)) {
    return { levels: [], usedLogMode: false };
  }

  const canUseLog = Boolean(options?.logMode) && aPrice > 0 && bPrice > 0 && cPrice > 0;
  const levels: FibLevel[] = ratios
    .filter((r) => Number.isFinite(r))
    .map((ratio) => {
      const price = canUseLog
        ? cPrice * Math.pow(bPrice / aPrice, ratio)
        : cPrice + ratio * (bPrice - aPrice);
      return { ratio, label: formatRatioLabel(ratio), price };
    })
    .filter((lvl) => Number.isFinite(lvl.price));

  return { levels, usedLogMode: canUseLog };
}

export interface PositionPlanInput {
  side: PositionSide;
  entry: number;
  takeProfit: number;
  stopLoss: number;
  accountSize?: number;
  riskPct?: number;
}

export interface PositionPlanMetrics {
  side: PositionSide;
  entry: number;
  takeProfit: number;
  stopLoss: number;
  valid: boolean;
  riskAbs: number;
  rewardAbs: number;
  riskPctMove: number | null;
  rewardPctMove: number | null;
  rrRatio: number | null;
  accountSize: number;
  riskPct: number;
  riskAmount: number;
  suggestedQty: number | null;
  positionNotional: number | null;
}

/**
 * Deterministic long/short risk-reward & position sizing computation.
 * Guards against inverted ordering and zero/invalid stop distance (`rrRatio = null`).
 */
export function computePositionPlan(input: PositionPlanInput): PositionPlanMetrics {
  const { side, entry, takeProfit, stopLoss } = input;
  const accountSize =
    typeof input.accountSize === 'number' && Number.isFinite(input.accountSize) && input.accountSize > 0
      ? input.accountSize
      : 10_000;
  const riskPct =
    typeof input.riskPct === 'number' && Number.isFinite(input.riskPct) && input.riskPct > 0
      ? input.riskPct
      : 1;
  const riskAmount = accountSize * (riskPct / 100);

  const finite = Number.isFinite(entry) && Number.isFinite(takeProfit) && Number.isFinite(stopLoss) && entry > 0;
  const ordered =
    finite && (side === 'long' ? stopLoss < entry && takeProfit > entry : takeProfit < entry && stopLoss > entry);

  const riskAbs = finite ? (side === 'long' ? entry - stopLoss : stopLoss - entry) : 0;
  const rewardAbs = finite ? (side === 'long' ? takeProfit - entry : entry - takeProfit) : 0;

  if (!ordered || riskAbs <= 0 || rewardAbs <= 0) {
    return {
      side,
      entry,
      takeProfit,
      stopLoss,
      valid: false,
      riskAbs: Math.max(0, riskAbs),
      rewardAbs: Math.max(0, rewardAbs),
      riskPctMove: null,
      rewardPctMove: null,
      rrRatio: null,
      accountSize,
      riskPct,
      riskAmount,
      suggestedQty: null,
      positionNotional: null,
    };
  }

  const riskPctMove = (riskAbs / entry) * 100;
  const rewardPctMove = (rewardAbs / entry) * 100;
  const rrRatio = rewardAbs / riskAbs;
  const suggestedQty = riskAmount / riskAbs;
  const positionNotional = suggestedQty * entry;

  return {
    side,
    entry,
    takeProfit,
    stopLoss,
    valid: true,
    riskAbs,
    rewardAbs,
    riskPctMove,
    rewardPctMove,
    rrRatio,
    accountSize,
    riskPct,
    riskAmount,
    suggestedQty,
    positionNotional,
  };
}

export interface AnchorPointLike {
  timestamp?: number;
  dataIndex?: number;
  value?: number;
}

/**
 * Enforce 3-anchor geometry & directional ordering invariants for `positionPlan`:
 * - points[0] = Entry (left edge)
 * - points[1] = Take Profit (right edge)
 * - points[2] = Stop Loss (right edge, horizontally synced with points[1])
 * - Long:  SL < Entry < TP
 * - Short: TP < Entry < SL
 */
export function enforcePositionPlanAnchorOrder(
  points: AnchorPointLike[],
  side: PositionSide,
  performPointIndex: number,
): void {
  const p0 = points[0];
  const p1 = points[1];
  const p2 = points[2];
  if (!p0 || typeof p0.value !== 'number' || !Number.isFinite(p0.value)) return;

  const minGap = Math.max(Math.abs(p0.value) * 1e-4, 1e-8);

  // Sync horizontal coordinate (right edge) between TP (1) and SL (2)
  if (p1 && p2) {
    if (performPointIndex === 1) {
      if (typeof p1.timestamp === 'number') p2.timestamp = p1.timestamp;
      if (typeof p1.dataIndex === 'number') p2.dataIndex = p1.dataIndex;
    } else if (performPointIndex === 2) {
      if (typeof p2.timestamp === 'number') p1.timestamp = p2.timestamp;
      if (typeof p2.dataIndex === 'number') p1.dataIndex = p2.dataIndex;
    }
  }

  if (side === 'long') {
    if (p1 && typeof p1.value === 'number' && p1.value <= p0.value + minGap) {
      p1.value = p0.value + minGap;
    }
    if (p2 && typeof p2.value === 'number' && p2.value >= p0.value - minGap) {
      p2.value = Math.max(1e-8, p0.value - minGap);
    }
  } else {
    if (p1 && typeof p1.value === 'number' && p1.value >= p0.value - minGap) {
      p1.value = Math.max(1e-8, p0.value - minGap);
    }
    if (p2 && typeof p2.value === 'number' && p2.value <= p0.value + minGap) {
      p2.value = p0.value + minGap;
    }
  }
}

export interface MeasureCandleLike {
  timestamp: number;
  volume?: number;
}

export interface MeasureStats {
  priceDiff: number;
  priceDiffPct: number | null;
  barCount: number;
  durationMs: number;
  totalVolume: number;
}

function resolveCandleIndex(
  pt: AnchorPointLike,
  bars: readonly MeasureCandleLike[],
): number {
  if (typeof pt.dataIndex === 'number' && Number.isFinite(pt.dataIndex) && bars.length > 0) {
    return Math.max(0, Math.min(bars.length - 1, Math.round(pt.dataIndex)));
  }
  if (typeof pt.timestamp === 'number' && Number.isFinite(pt.timestamp) && bars.length > 0) {
    const exact = bars.findIndex((b) => b.timestamp === pt.timestamp);
    if (exact >= 0) return exact;
    let bestIdx = 0;
    let bestDiff = Math.abs(bars[0]!.timestamp - pt.timestamp);
    for (let i = 1; i < bars.length; i++) {
      const diff = Math.abs(bars[i]!.timestamp - pt.timestamp);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    return bestIdx;
  }
  return -1;
}

/**
 * Deterministic price, bar count, duration, and cumulative volume stats for `measureBox`.
 */
export function computeMeasureStats(
  start: AnchorPointLike,
  end: AnchorPointLike,
  kLineDataList: readonly MeasureCandleLike[],
): MeasureStats {
  const startVal = typeof start.value === 'number' && Number.isFinite(start.value) ? start.value : 0;
  const endVal = typeof end.value === 'number' && Number.isFinite(end.value) ? end.value : 0;
  const priceDiff = endVal - startVal;
  const priceDiffPct = startVal !== 0 ? (priceDiff / startVal) * 100 : null;

  const startTs = typeof start.timestamp === 'number' && Number.isFinite(start.timestamp) ? start.timestamp : 0;
  const endTs = typeof end.timestamp === 'number' && Number.isFinite(end.timestamp) ? end.timestamp : 0;
  const durationMs = Math.abs(endTs - startTs);

  if (kLineDataList.length === 0) {
    return { priceDiff, priceDiffPct, barCount: 0, durationMs, totalVolume: 0 };
  }

  const idxA = resolveCandleIndex(start, kLineDataList);
  const idxB = resolveCandleIndex(end, kLineDataList);
  if (idxA < 0 || idxB < 0) {
    return { priceDiff, priceDiffPct, barCount: 0, durationMs, totalVolume: 0 };
  }

  const lo = Math.min(idxA, idxB);
  const hi = Math.max(idxA, idxB);
  const barCount = hi - lo;
  let totalVolume = 0;
  for (let i = lo; i <= hi; i++) {
    const v = kLineDataList[i]?.volume;
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
      totalVolume += v;
    }
  }

  const resolvedDuration =
    durationMs > 0
      ? durationMs
      : Math.abs((kLineDataList[hi]?.timestamp ?? 0) - (kLineDataList[lo]?.timestamp ?? 0));

  return { priceDiff, priceDiffPct, barCount, durationMs: resolvedDuration, totalVolume };
}

export function formatDurationCompact(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return '0m';
  const totalMinutes = Math.round(durationMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${days}天${hours}时` : `${days}天`;
  if (hours > 0) return mins > 0 ? `${hours}时${mins}分` : `${hours}时`;
  return `${Math.max(1, mins)}分`;
}

export interface OhlcLike {
  open: number;
  high: number;
  low: number;
  close: number;
}

/**
 * Pure OHLC magnet snapping helper (mirrors klinecharts v10.1.1 native weak_magnet / strong_magnet logic).
 */
export function snapToOHLC(
  price: number,
  candle: OhlcLike | null | undefined,
  mode: MagnetMode,
  options?: { highPxDist?: number; lowPxDist?: number; sensitivityPx?: number },
): number {
  if (mode === 'off' || !candle || !Number.isFinite(price)) return price;

  const { open, high, low, close } = candle;
  const maxBody = Math.max(open, close);
  const minBody = Math.min(open, close);
  const sensitivity = options?.sensitivityPx ?? 14;

  if (price > high) {
    if (mode === 'weak') {
      const dist = options?.highPxDist;
      if (typeof dist === 'number' && dist > sensitivity) return price;
    }
    return high;
  }

  if (price < low) {
    if (mode === 'weak') {
      const dist = options?.lowPxDist;
      if (typeof dist === 'number' && dist > sensitivity) return price;
    }
    return low;
  }

  // Inside [low, high]: snap to nearest of high / maxBody / minBody / low
  if (price > maxBody) {
    return price - maxBody < high - price ? maxBody : high;
  }
  if (price < minBody) {
    return price - low < minBody - price ? low : minBody;
  }
  return maxBody - price < price - minBody ? maxBody : minBody;
}

/* ============================================================================
 * Phase 2: Fibonacci Channel & Fibonacci Time Zone (Pure DOM-free Math)
 * ============================================================================ */

export type FibChannelPresetId = 'standard' | 'equal';

export const FIB_CHANNEL_PRESETS: Record<FibChannelPresetId, readonly number[]> = {
  standard: [0, 0.236, 0.382, 0.5, 0.618, 1, 1.618],
  equal: [0, 0.5, 1],
};

export const FIB_CHANNEL_PRESET_LABELS: Record<FibChannelPresetId, string> = {
  standard: '标准通道',
  equal: '等距通道',
};

export const DEFAULT_FIB_TIME_ZONES: readonly number[] = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144];

export interface IndexedPricePoint {
  index: number;
  price: number;
}

export interface FibChannelLine {
  ratio: number;
  label: string;
  /** Baseline value at anchor index i1 */
  pAtStart: number;
  /** Value at anchor index i2 */
  pAtEnd: number;
  /** Evaluate exact channel price at any bar index (supports extrapolation) */
  priceAtIndex: (barIndex: number) => number;
}

export interface FibChannelResult {
  valid: boolean;
  usedLogMode: boolean;
  i1: number;
  i2: number;
  i3: number;
  slope: number;
  offset: number;
  lines: FibChannelLine[];
  priceAt: (barIndex: number, ratio: number) => number | null;
}

/**
 * 3-point Fibonacci Channel:
 * - A(i1, P1) & B(i2, P2) define the baseline slope.
 * - C(i3, P3) defines the parallel channel width/offset.
 * - Linear: k = (P2 - P1) / (i2 - i1), dP = P3 - (P1 + k*(i3 - i1)),
 *           P(i, r) = P1 + k*(i - i1) + r*dP
 * - Log (`logMode: true` and all positive prices; safe linear fallback otherwise):
 *           compute k, dP in ln(P) space and restore via Math.exp(...)
 */
export function computeFibChannel(
  a: IndexedPricePoint,
  b: IndexedPricePoint,
  c: IndexedPricePoint,
  options?: {
    preset?: FibChannelPresetId;
    ratios?: readonly number[];
    logMode?: boolean;
  },
): FibChannelResult {
  const empty: FibChannelResult = {
    valid: false,
    usedLogMode: false,
    i1: a.index,
    i2: b.index,
    i3: c.index,
    slope: 0,
    offset: 0,
    lines: [],
    priceAt: () => null,
  };

  if (
    !Number.isFinite(a.index) ||
    !Number.isFinite(b.index) ||
    !Number.isFinite(c.index) ||
    !Number.isFinite(a.price) ||
    !Number.isFinite(b.price) ||
    !Number.isFinite(c.price) ||
    b.index === a.index
  ) {
    return empty;
  }

  const ratios =
    options?.ratios && options.ratios.length > 0
      ? options.ratios
      : FIB_CHANNEL_PRESETS[options?.preset ?? 'standard'];

  const canUseLog = Boolean(options?.logMode) && a.price > 0 && b.price > 0 && c.price > 0;
  const di = b.index - a.index;
  const p1 = canUseLog ? Math.log(a.price) : a.price;
  const p2 = canUseLog ? Math.log(b.price) : b.price;
  const p3 = canUseLog ? Math.log(c.price) : c.price;

  const slope = (p2 - p1) / di;
  const baselineAtC = p1 + slope * (c.index - a.index);
  const offset = p3 - baselineAtC;

  const priceAt = (barIndex: number, ratio: number): number | null => {
    if (!Number.isFinite(barIndex) || !Number.isFinite(ratio)) return null;
    const raw = p1 + slope * (barIndex - a.index) + ratio * offset;
    const val = canUseLog ? Math.exp(raw) : raw;
    return Number.isFinite(val) ? val : null;
  };

  const lines: FibChannelLine[] = ratios
    .filter((r) => Number.isFinite(r))
    .map((ratio) => {
      const pAtStart = priceAt(a.index, ratio);
      const pAtEnd = priceAt(b.index, ratio);
      if (pAtStart === null || pAtEnd === null) return null;
      return {
        ratio,
        label: formatRatioLabel(ratio),
        pAtStart,
        pAtEnd,
        priceAtIndex: (idx: number) => priceAt(idx, ratio) ?? NaN,
      };
    })
    .filter((l): l is FibChannelLine => l !== null);

  return {
    valid: lines.length > 0,
    usedLogMode: canUseLog,
    i1: a.index,
    i2: b.index,
    i3: c.index,
    slope,
    offset,
    lines,
    priceAt,
  };
}

export interface FibTimeZoneMark {
  fib: number;
  label: string;
  barIndex: number;
  isFuture: boolean;
}

/**
 * Compute Fibonacci Time Zone vertical bar indices strictly in data-index space:
 *   i_k = i1 + F_k * (i2 - i1)
 * NEVER multiplies millisecond timestamps (avoids A-share/US-stock session & holiday drift).
 */
export function computeFibTimeZones(
  i1: number,
  i2: number,
  options?: {
    sequence?: readonly number[];
    lastBarIndex?: number;
    maxFutureOffset?: number;
  },
): FibTimeZoneMark[] {
  if (!Number.isFinite(i1) || !Number.isFinite(i2) || i1 === i2) return [];
  const seq =
    options?.sequence && options.sequence.length > 0 ? options.sequence : DEFAULT_FIB_TIME_ZONES;
  const span = i2 - i1;
  const lastIdx = options?.lastBarIndex ?? Number.POSITIVE_INFINITY;
  const maxIdx =
    Number.isFinite(lastIdx) && typeof options?.maxFutureOffset === 'number'
      ? lastIdx + options.maxFutureOffset
      : Number.POSITIVE_INFINITY;

  const out: FibTimeZoneMark[] = [];
  for (const fib of seq) {
    if (!Number.isFinite(fib) || fib < 0) continue;
    const barIndex = i1 + fib * span;
    if (!Number.isFinite(barIndex)) continue;
    if (span > 0 && barIndex > maxIdx) continue;
    out.push({
      fib,
      label: String(fib),
      barIndex,
      isFuture: Number.isFinite(lastIdx) ? barIndex > lastIdx : false,
    });
  }
  return out;
}

/**
 * Convert any bar index (including future blank area >= dataList.length) into screen X pixels.
 * Prefers klinecharts v10.1.1 native `xAxis.convertToPixel`, with safe linear fallback.
 */
export function projectBarIndexToX(
  barIndex: number,
  lastIdx: number,
  convertToPixel: (idx: number) => number,
  fallbackBarSpacing = 8,
): number {
  const native = convertToPixel(barIndex);
  if (Number.isFinite(native)) return native;
  const lastX = convertToPixel(lastIdx);
  if (Number.isFinite(lastX)) {
    const prevX = lastIdx > 0 ? convertToPixel(lastIdx - 1) : NaN;
    const spacing =
      Number.isFinite(prevX) && lastX !== prevX ? lastX - prevX : fallbackBarSpacing;
    return lastX + (barIndex - lastIdx) * spacing;
  }
  return NaN;
}

/**
 * Resolve an anchor's bar index against loaded candles.
 * Returns null if anchor timestamp is missing or strictly outside tolerance when `strict: true`.
 */
export function resolveAnchorBarIndex(
  pt: { dataIndex?: number; timestamp?: number },
  bars: readonly { timestamp: number }[],
  options?: { allowExtrapolateFromIndex?: boolean },
): number | null {
  if (typeof pt.dataIndex === 'number' && Number.isFinite(pt.dataIndex)) {
    if (options?.allowExtrapolateFromIndex !== false) return pt.dataIndex;
    if (pt.dataIndex >= 0 && pt.dataIndex < bars.length) return pt.dataIndex;
  }
  if (typeof pt.timestamp === 'number' && Number.isFinite(pt.timestamp) && bars.length > 0) {
    let lo = 0;
    let hi = bars.length - 1;
    if (pt.timestamp < bars[0]!.timestamp || pt.timestamp > bars[hi]!.timestamp) {
      return null;
    }
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const t = bars[mid]!.timestamp;
      if (t === pt.timestamp) return mid;
      if (t < pt.timestamp) lo = mid + 1;
      else hi = mid - 1;
    }
    const leftIdx = Math.max(0, hi);
    const rightIdx = Math.min(bars.length - 1, lo);
    return Math.abs(bars[leftIdx]!.timestamp - pt.timestamp) <=
      Math.abs(bars[rightIdx]!.timestamp - pt.timestamp)
      ? leftIdx
      : rightIdx;
  }
  return null;
}
