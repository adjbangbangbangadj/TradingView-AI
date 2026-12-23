/**
 * Pure, deterministic, DOM-free math engine for Phase 3A volume tools:
 * - Fixed Range Volume Profile (`proFRVP`): buy/sell split histogram, POC, VAH/VAL (70% VA).
 * - Anchored VWAP (`anchoredVwap`): cumulative TP-weighted mean + ±kσ stdev bands.
 *
 * Includes bounded LRU/Map caches keyed with explicit timestamps (`startTs` / `endTs`)
 * so crosshair mousemove re-renders return in O(1) and NEVER collide across symbols/timeframes.
 */

export interface OhlcvBarLike {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface VolumeProfileBin {
  index: number;
  low: number;
  high: number;
  mid: number;
  buyVol: number;
  sellVol: number;
  totalVol: number;
  inValueArea: boolean;
}

export interface VolumeProfileResult {
  valid: boolean;
  startIndex: number;
  endIndex: number;
  minLow: number;
  maxHigh: number;
  rowCount: number;
  totalVolume: number;
  pocIndex: number;
  pocPrice: number;
  vahPrice: number;
  valPrice: number;
  maxBinVol: number;
  bins: VolumeProfileBin[];
}

export const DEFAULT_FRVP_ROW_COUNT = 24;
export const DEFAULT_FRVP_VALUE_AREA_PCT = 0.7;

export function computeFixedRangeVolumeProfile(
  bars: readonly OhlcvBarLike[],
  rawStartIndex: number,
  rawEndIndex: number,
  options?: { rowCount?: number; valueAreaPct?: number },
): VolumeProfileResult {
  const rowCount = Math.max(4, Math.min(100, Math.round(options?.rowCount ?? DEFAULT_FRVP_ROW_COUNT)));
  const valueAreaPct = Math.max(0.1, Math.min(1, options?.valueAreaPct ?? DEFAULT_FRVP_VALUE_AREA_PCT));

  const empty: VolumeProfileResult = {
    valid: false,
    startIndex: 0,
    endIndex: 0,
    minLow: 0,
    maxHigh: 0,
    rowCount,
    totalVolume: 0,
    pocIndex: -1,
    pocPrice: 0,
    vahPrice: 0,
    valPrice: 0,
    maxBinVol: 0,
    bins: [],
  };

  if (bars.length === 0 || !Number.isFinite(rawStartIndex) || !Number.isFinite(rawEndIndex)) {
    return empty;
  }

  const startIndex = Math.max(0, Math.min(bars.length - 1, Math.round(Math.min(rawStartIndex, rawEndIndex))));
  const endIndex = Math.max(0, Math.min(bars.length - 1, Math.round(Math.max(rawStartIndex, rawEndIndex))));

  let minLow = Number.POSITIVE_INFINITY;
  let maxHigh = Number.NEGATIVE_INFINITY;
  let totalVolume = 0;

  for (let i = startIndex; i <= endIndex; i++) {
    const b = bars[i]!;
    if (!Number.isFinite(b.low) || !Number.isFinite(b.high)) continue;
    if (b.low < minLow) minLow = b.low;
    if (b.high > maxHigh) maxHigh = b.high;
    const v = typeof b.volume === 'number' && Number.isFinite(b.volume) && b.volume > 0 ? b.volume : 0;
    totalVolume += v;
  }

  if (!Number.isFinite(minLow) || !Number.isFinite(maxHigh) || totalVolume <= 0) {
    return empty;
  }

  // Degenerate flat-price range (maxHigh === minLow): single valid POC row, zero NaN
  if (maxHigh <= minLow) {
    const mid = minLow;
    let buyVol = 0;
    let sellVol = 0;
    for (let i = startIndex; i <= endIndex; i++) {
      const b = bars[i]!;
      const v = typeof b.volume === 'number' && Number.isFinite(b.volume) && b.volume > 0 ? b.volume : 0;
      if (b.close >= b.open) buyVol += v;
      else sellVol += v;
    }
    return {
      valid: true,
      startIndex,
      endIndex,
      minLow,
      maxHigh,
      rowCount: 1,
      totalVolume,
      pocIndex: 0,
      pocPrice: mid,
      vahPrice: mid,
      valPrice: mid,
      maxBinVol: totalVolume,
      bins: [
        {
          index: 0,
          low: minLow,
          high: maxHigh,
          mid,
          buyVol,
          sellVol,
          totalVol: totalVolume,
          inValueArea: true,
        },
      ],
    };
  }

  const binSize = (maxHigh - minLow) / rowCount;
  const bins: VolumeProfileBin[] = Array.from({ length: rowCount }, (_, i) => {
    const low = minLow + i * binSize;
    const high = i === rowCount - 1 ? maxHigh : low + binSize;
    return {
      index: i,
      low,
      high,
      mid: (low + high) / 2,
      buyVol: 0,
      sellVol: 0,
      totalVol: 0,
      inValueArea: false,
    };
  });

  for (let i = startIndex; i <= endIndex; i++) {
    const b = bars[i]!;
    const vol = typeof b.volume === 'number' && Number.isFinite(b.volume) && b.volume > 0 ? b.volume : 0;
    if (vol <= 0 || !Number.isFinite(b.low) || !Number.isFinite(b.high)) continue;

    const isBuy = b.close >= b.open;
    const barRange = b.high - b.low;

    if (barRange <= 1e-12) {
      const idx = Math.max(0, Math.min(rowCount - 1, Math.floor((b.close - minLow) / binSize)));
      const bin = bins[idx]!;
      if (isBuy) bin.buyVol += vol;
      else bin.sellVol += vol;
      bin.totalVol += vol;
      continue;
    }

    const loIdx = Math.max(0, Math.min(rowCount - 1, Math.floor((b.low - minLow) / binSize)));
    const hiIdx = Math.max(0, Math.min(rowCount - 1, Math.floor((b.high - minLow) / binSize)));
    for (let j = loIdx; j <= hiIdx; j++) {
      const bin = bins[j]!;
      const overlapLo = Math.max(b.low, bin.low);
      const overlapHi = Math.min(b.high, bin.high);
      const overlap = Math.max(0, overlapHi - overlapLo);
      if (overlap <= 0) continue;
      const portion = (overlap / barRange) * vol;
      if (isBuy) bin.buyVol += portion;
      else bin.sellVol += portion;
      bin.totalVol += portion;
    }
  }

  // Locate POC (highest-volume bin)
  let pocIndex = 0;
  let maxBinVol = bins[0]!.totalVol;
  for (let i = 1; i < bins.length; i++) {
    if (bins[i]!.totalVol > maxBinVol) {
      maxBinVol = bins[i]!.totalVol;
      pocIndex = i;
    }
  }

  // Greedy Value Area expansion around POC until accumulated volume >= totalVolume * valueAreaPct
  const targetVol = totalVolume * valueAreaPct;
  let vaLow = pocIndex;
  let vaHigh = pocIndex;
  let accVol = bins[pocIndex]!.totalVol;
  bins[pocIndex]!.inValueArea = true;

  while (accVol < targetVol && (vaLow > 0 || vaHigh < rowCount - 1)) {
    const downVol = vaLow > 0 ? bins[vaLow - 1]!.totalVol : -1;
    const upVol = vaHigh < rowCount - 1 ? bins[vaHigh + 1]!.totalVol : -1;
    if (upVol >= downVol && vaHigh < rowCount - 1) {
      vaHigh += 1;
      accVol += bins[vaHigh]!.totalVol;
      bins[vaHigh]!.inValueArea = true;
    } else if (vaLow > 0) {
      vaLow -= 1;
      accVol += bins[vaLow]!.totalVol;
      bins[vaLow]!.inValueArea = true;
    } else {
      break;
    }
  }

  return {
    valid: maxBinVol > 0,
    startIndex,
    endIndex,
    minLow,
    maxHigh,
    rowCount,
    totalVolume,
    pocIndex,
    pocPrice: bins[pocIndex]!.mid,
    vahPrice: bins[vaHigh]!.high,
    valPrice: bins[vaLow]!.low,
    maxBinVol,
    bins,
  };
}

export interface AnchoredVwapPoint {
  index: number;
  timestamp: number;
  vwap: number;
  stdev: number;
  bands: Record<number, { upper: number; lower: number }>;
}

/**
 * Anchored VWAP starting at `anchorIndex`:
 * - Typical price TP = (H + L + C) / 3
 * - Volume-weighted cumulative variance: max(0, cumPV2 / cumVol - vwap^2)
 * - Zero-volume bars safely carry forward the previous valid VWAP & stdev.
 */
export function computeAnchoredVwap(
  bars: readonly OhlcvBarLike[],
  rawAnchorIndex: number,
  options?: { stdevMultipliers?: readonly number[] },
): AnchoredVwapPoint[] {
  if (bars.length === 0 || !Number.isFinite(rawAnchorIndex)) return [];
  const anchorIndex = Math.max(0, Math.min(bars.length - 1, Math.round(rawAnchorIndex)));
  const multipliers =
    options?.stdevMultipliers && options.stdevMultipliers.length > 0
      ? options.stdevMultipliers
      : [1, 2];

  const out: AnchoredVwapPoint[] = [];
  let cumVol = 0;
  let cumPV = 0;
  let cumPV2 = 0;
  let prevVwap: number | null = null;
  let prevStdev = 0;

  for (let i = anchorIndex; i < bars.length; i++) {
    const b = bars[i]!;
    if (!Number.isFinite(b.high) || !Number.isFinite(b.low) || !Number.isFinite(b.close)) {
      continue;
    }
    const tp = (b.high + b.low + b.close) / 3;
    const vol = typeof b.volume === 'number' && Number.isFinite(b.volume) && b.volume > 0 ? b.volume : 0;

    if (vol > 0) {
      cumVol += vol;
      cumPV += tp * vol;
      cumPV2 += tp * tp * vol;
    }

    let vwap: number;
    let stdev: number;
    if (cumVol > 0) {
      vwap = cumPV / cumVol;
      const variance = Math.max(0, cumPV2 / cumVol - vwap * vwap);
      stdev = Math.sqrt(variance);
      prevVwap = vwap;
      prevStdev = stdev;
    } else if (prevVwap !== null) {
      vwap = prevVwap;
      stdev = prevStdev;
    } else {
      vwap = tp;
      stdev = 0;
    }

    const bands: Record<number, { upper: number; lower: number }> = {};
    for (const k of multipliers) {
      if (!Number.isFinite(k) || k <= 0) continue;
      bands[k] = { upper: vwap + k * stdev, lower: vwap - k * stdev };
    }

    out.push({ index: i, timestamp: b.timestamp, vwap, stdev, bands });
  }

  return out;
}

/* ============================================================================
 * Bounded per-overlay caches keyed with explicit timestamps (anti-collision!)
 * ============================================================================ */

const MAX_CACHE_ENTRIES = 64;

interface FrvpCacheEntry {
  sig: string;
  result: VolumeProfileResult;
}
interface AvwapCacheEntry {
  sig: string;
  result: AnchoredVwapPoint[];
}

const frvpCache = new Map<string, FrvpCacheEntry>();
const avwapCache = new Map<string, AvwapCacheEntry>();

function touchMap<T>(map: Map<string, T>, key: string, value: T): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

export function getCachedVolumeProfile(
  overlayId: string,
  bars: readonly OhlcvBarLike[],
  startIndex: number,
  endIndex: number,
  options?: { rowCount?: number; valueAreaPct?: number },
): VolumeProfileResult {
  const lo = Math.max(0, Math.min(bars.length - 1, Math.round(Math.min(startIndex, endIndex))));
  const hi = Math.max(0, Math.min(bars.length - 1, Math.round(Math.max(startIndex, endIndex))));
  const startTs = bars[lo]?.timestamp ?? 0;
  const endTs = bars[hi]?.timestamp ?? 0;
  const tail = bars.at(-1);
  const rc = options?.rowCount ?? DEFAULT_FRVP_ROW_COUNT;
  const va = options?.valueAreaPct ?? DEFAULT_FRVP_VALUE_AREA_PCT;
  const sig = `${lo}:${hi}:${startTs}:${endTs}:${rc}:${va}:${bars.length}:${tail?.close ?? 0}:${tail?.volume ?? 0}`;

  const hit = frvpCache.get(overlayId);
  if (hit && hit.sig === sig) {
    return hit.result;
  }
  const result = computeFixedRangeVolumeProfile(bars, lo, hi, options);
  touchMap(frvpCache, overlayId, { sig, result });
  return result;
}

export function getCachedAnchoredVwap(
  overlayId: string,
  bars: readonly OhlcvBarLike[],
  anchorIndex: number,
  options?: { stdevMultipliers?: readonly number[] },
): AnchoredVwapPoint[] {
  const idx = Math.max(0, Math.min(bars.length - 1, Math.round(anchorIndex)));
  const startTs = bars[idx]?.timestamp ?? 0;
  const tail = bars.at(-1);
  const endTs = tail?.timestamp ?? 0;
  const multKey = (options?.stdevMultipliers ?? [1, 2]).join(',');
  const sig = `${idx}:${startTs}:${endTs}:${bars.length}:${tail?.close ?? 0}:${tail?.volume ?? 0}:${multKey}`;

  const hit = avwapCache.get(overlayId);
  if (hit && hit.sig === sig) {
    return hit.result;
  }
  const result = computeAnchoredVwap(bars, idx, options);
  touchMap(avwapCache, overlayId, { sig, result });
  return result;
}

export function clearVolumeProfileCaches(): void {
  frvpCache.clear();
  avwapCache.clear();
}

/**
 * Deduplicate consecutive near-identical vertices (e.g. from double-click completion on `pathDrawing`).
 */
export function deduplicatePathPoints<T extends { timestamp?: number; value?: number }>(
  points: readonly T[],
): T[] {
  const out: T[] = [];
  for (const pt of points) {
    if (!pt || typeof pt.value !== 'number' || !Number.isFinite(pt.value)) continue;
    const prev = out.at(-1);
    if (prev && prev.timestamp === pt.timestamp && Math.abs((prev.value ?? 0) - pt.value) < 1e-10) {
      continue;
    }
    out.push(pt);
  }
  return out;
}
