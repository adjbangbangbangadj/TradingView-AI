import { USER_RECT_OVERLAY, type UserOverlayKind } from './constants';
import type { Candle, MarketType } from '../types';

export const USER_DRAWINGS_STORAGE_KEY = 'ai-chart-studio-drawings-v1';

export interface PersistedPoint {
  timestamp: number;
  value: number;
}

export interface PersistedUserDrawing {
  id: string;
  name: UserOverlayKind;
  points: PersistedPoint[];
  createdAt: number;
  updatedAt: number;
}

export interface TrendlineProjection {
  projectedPrice: number;
  slopeDirection: '上升趋势线' | '下降趋势线' | '水平趋势线';
  diffPct: number | null;
}

export interface UserDrawingDescription {
  id: string;
  kindLabel: string;
  name: UserOverlayKind;
  points: PersistedPoint[];
  projection?: TrendlineProjection | null;
  fibLevels?: { level: string; price: number }[];
  rangeBounds?: { low: number; high: number; spanPct: number };
}

export function drawingStorageKey(market: MarketType, symbol: string): string {
  return `${market}:${symbol.toUpperCase()}`;
}

// SSR / Node fallback map
const memoryFallback = new Map<string, PersistedUserDrawing[]>();

function readAllMap(): Record<string, PersistedUserDrawing[]> {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return Object.fromEntries(memoryFallback.entries());
  }
  try {
    const raw = window.localStorage.getItem(USER_DRAWINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PersistedUserDrawing[]>) : {};
  } catch {
    return {};
  }
}

function writeAllMap(map: Record<string, PersistedUserDrawing[]>): void {
  memoryFallback.clear();
  for (const [k, v] of Object.entries(map)) memoryFallback.set(k, v);
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    window.localStorage.setItem(USER_DRAWINGS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* quota / private mode */
  }
}

export function loadUserDrawings(market: MarketType, symbol: string): PersistedUserDrawing[] {
  const key = drawingStorageKey(market, symbol);
  const all = readAllMap();
  const list = all[key];
  return Array.isArray(list) ? list : [];
}

export function saveUserDrawings(
  market: MarketType,
  symbol: string,
  drawings: readonly PersistedUserDrawing[],
): void {
  const key = drawingStorageKey(market, symbol);
  const all = readAllMap();
  if (drawings.length === 0) {
    delete all[key];
  } else {
    all[key] = [...drawings];
  }
  writeAllMap(all);
}

/**
 * Deterministically project a 2-point trendline (segment or rayLine) onto `targetTimestamp`.
 * Returns null if points share the exact same timestamp or contain non-finite values.
 */
export function projectTrendlinePrice(
  p1: PersistedPoint,
  p2: PersistedPoint,
  targetTimestamp: number,
  currentClose?: number,
): TrendlineProjection | null {
  if (
    !Number.isFinite(p1.timestamp) ||
    !Number.isFinite(p1.value) ||
    !Number.isFinite(p2.timestamp) ||
    !Number.isFinite(p2.value) ||
    !Number.isFinite(targetTimestamp)
  ) {
    return null;
  }
  const dt = p2.timestamp - p1.timestamp;
  if (dt === 0) return null;

  const slope = (p2.value - p1.value) / dt;
  const projectedPrice = p1.value + slope * (targetTimestamp - p1.timestamp);
  if (!Number.isFinite(projectedPrice) || projectedPrice <= 0) return null;

  // Direction is determined chronologically (earlier anchor -> later anchor)
  const [earlier, later] = p1.timestamp < p2.timestamp ? [p1, p2] : [p2, p1];
  const relSlope = Math.abs(later.value - earlier.value) / Math.max(1e-9, earlier.value);
  const slopeDirection =
    relSlope < 0.0005
      ? '水平趋势线'
      : later.value > earlier.value
        ? '上升趋势线'
        : '下降趋势线';

  const diffPct =
    typeof currentClose === 'number' && Number.isFinite(currentClose) && currentClose > 0
      ? Number((((currentClose - projectedPrice) / projectedPrice) * 100).toFixed(2))
      : null;

  return {
    projectedPrice,
    slopeDirection,
    diffPct,
  };
}

/**
 * Precompute key Fibonacci retracement levels (0.382 / 0.5 / 0.618) between two anchor prices.
 */
export function computeFibLevels(p1: PersistedPoint, p2: PersistedPoint): { level: string; price: number }[] {
  const diff = p2.value - p1.value;
  return [
    { level: '0.382', price: p2.value - diff * 0.382 },
    { level: '0.5', price: p2.value - diff * 0.5 },
    { level: '0.618', price: p2.value - diff * 0.618 },
  ];
}

const KIND_LABELS: Record<UserOverlayKind, string> = {
  horizontalStraightLine: '手绘水平线',
  segment: '手绘趋势线段',
  rayLine: '手绘趋势射线',
  [USER_RECT_OVERLAY]: '手绘价格区间',
  fibonacciLine: '手绘斐波那契',
};

export function describeUserDrawing(
  drawing: PersistedUserDrawing,
  latestCandle?: Candle | null,
): UserDrawingDescription {
  const base: UserDrawingDescription = {
    id: drawing.id,
    name: drawing.name,
    kindLabel: KIND_LABELS[drawing.name],
    points: drawing.points,
  };

  const [p1, p2] = drawing.points;
  if ((drawing.name === 'segment' || drawing.name === 'rayLine') && p1 && p2 && latestCandle) {
    base.projection = projectTrendlinePrice(p1, p2, latestCandle.timestamp, latestCandle.close);
  } else if (drawing.name === 'fibonacciLine' && p1 && p2) {
    base.fibLevels = computeFibLevels(p1, p2);
  } else if (drawing.name === USER_RECT_OVERLAY && p1 && p2) {
    const low = Math.min(p1.value, p2.value);
    const high = Math.max(p1.value, p2.value);
    base.rangeBounds = {
      low,
      high,
      spanPct: low > 0 ? Number((((high - low) / low) * 100).toFixed(2)) : 0,
    };
  }
  return base;
}
