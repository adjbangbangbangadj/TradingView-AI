import { TIMEFRAMES, type Timeframe } from '../types';

export type VisibilityMode = 'all' | 'current_and_lower' | 'custom';

export interface TimeframeVisibility {
  mode: VisibilityMode;
  /** Used when mode === 'custom' */
  timeframes?: Timeframe[];
  /** Reference timeframe captured when user picks mode === 'current_and_lower' */
  baseTimeframe?: Timeframe;
}

export const DEFAULT_VISIBILITY: TimeframeVisibility = { mode: 'all' };

const TF_INDEX: Record<Timeframe, number> = Object.fromEntries(
  TIMEFRAMES.map((tf, i) => [tf, i]),
) as Record<Timeframe, number>;

/**
 * Determine whether a drawing should be mounted on the canvas & serialized for `activeTimeframe`.
 * Legacy drawings without `visibility` always default to visible across all timeframes.
 */
export function isDrawingVisibleOnTimeframe(
  visibility: TimeframeVisibility | undefined,
  activeTimeframe: Timeframe,
): boolean {
  if (!visibility || visibility.mode === 'all') return true;
  if (visibility.mode === 'current_and_lower') {
    if (!visibility.baseTimeframe) return true;
    return TF_INDEX[activeTimeframe] <= TF_INDEX[visibility.baseTimeframe];
  }
  if (visibility.mode === 'custom') {
    const list = visibility.timeframes;
    if (!Array.isArray(list) || list.length === 0) return false;
    return list.includes(activeTimeframe);
  }
  return true;
}

/**
 * Pick the closest timeframe where a hidden drawing becomes visible (prefers closest to `currentTimeframe`).
 * Returns null if the drawing has no valid visible timeframe.
 */
export function findClosestVisibleTimeframe(
  visibility: TimeframeVisibility | undefined,
  currentTimeframe: Timeframe,
): Timeframe | null {
  if (isDrawingVisibleOnTimeframe(visibility, currentTimeframe)) return currentTimeframe;
  const candidates = TIMEFRAMES.filter((tf) => isDrawingVisibleOnTimeframe(visibility, tf));
  if (candidates.length === 0) return null;
  const curIdx = TF_INDEX[currentTimeframe];
  let best = candidates[0]!;
  let bestDist = Math.abs(TF_INDEX[best] - curIdx);
  for (let i = 1; i < candidates.length; i++) {
    const dist = Math.abs(TF_INDEX[candidates[i]!] - curIdx);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidates[i]!;
    }
  }
  return best;
}

export function describeVisibility(visibility: TimeframeVisibility | undefined): string {
  if (!visibility || visibility.mode === 'all') return '全部周期';
  if (visibility.mode === 'current_and_lower') {
    return visibility.baseTimeframe ? `≤ ${visibility.baseTimeframe}` : '当前及更小';
  }
  const list = visibility.timeframes ?? [];
  return list.length > 0 ? list.join('/') : '已隐藏';
}
