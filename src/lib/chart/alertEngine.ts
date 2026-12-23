/**
 * Pure, deterministic real-time drawing price-touch alert evaluation engine (DOM-free).
 * Evaluates crossings strictly when a live baseline price exists (`prevPrice !== null`),
 * safely skips non-finite / out-of-window anchors without ever firing NaN false alarms.
 */

import {
  ANCHORED_VWAP_OVERLAY,
  HARMONIC_ABCD_OVERLAY,
  HARMONIC_XABCD_OVERLAY,
  HORIZONTAL_RAY_OVERLAY,
  POSITION_PLAN_OVERLAY,
  PRO_FIB_CHANNEL_OVERLAY,
  PRO_FIB_EXTENSION_OVERLAY,
  PRO_FIB_RETRACEMENT_OVERLAY,
  PRO_FRVP_OVERLAY,
  PRO_ZONE_BOX_OVERLAY,
  USER_RECT_OVERLAY,
  type UserOverlayKind,
} from './constants';
import {
  computeFibChannel,
  computeFibExtension,
  computeFibRetracement,
  resolveAnchorBarIndex,
} from './fibonacciMath';
import {
  DEFAULT_FRVP_ROW_COUNT,
  DEFAULT_FRVP_VALUE_AREA_PCT,
  getCachedAnchoredVwap,
  getCachedVolumeProfile,
} from './volumeProfileMath';
import type { PersistedPoint, PersistedUserDrawing } from './userDrawings';
import type { Candle } from '../types';

export type AlertCondition = 'cross_either' | 'cross_up' | 'cross_down';
export type AlertTriggerMode = 'once' | 'once_per_bar';

export interface DrawingAlertConfig {
  enabled: boolean;
  condition: AlertCondition;
  triggerMode: AlertTriggerMode;
  triggeredAt?: number;
  lastTriggeredBarTs?: number;
  soundEnabled?: boolean;
  note?: string;
}

export const DEFAULT_ALERT_CONFIG: DrawingAlertConfig = {
  enabled: false,
  condition: 'cross_either',
  triggerMode: 'once_per_bar',
  soundEnabled: false,
  note: '',
};

export interface AlertTargetLevel {
  label: string;
  price: number;
}

export interface TriggeredAlertEvent {
  id: string;
  drawingId: string;
  drawingName: UserOverlayKind;
  levelLabel: string;
  targetPrice: number;
  hitPrice: number;
  prevPrice: number;
  direction: 'up' | 'down';
  triggeredAt: number;
  barTimestamp: number;
  soundEnabled: boolean;
  note?: string;
  /** Patch to persist back onto the drawing's `config.alert` strictly by ID */
  alertPatch: Partial<DrawingAlertConfig>;
}

/**
 * Safely interpolate/extrapolate a 2-point line in timestamp space when anchors
 * lie outside the currently loaded candle window. Returns null if degenerate or non-finite.
 */
function interpolateLineByTimestamp(
  p1: PersistedPoint,
  p2: PersistedPoint,
  targetTs: number,
): number | null {
  if (
    !Number.isFinite(p1.timestamp) ||
    !Number.isFinite(p2.timestamp) ||
    !Number.isFinite(p1.value) ||
    !Number.isFinite(p2.value) ||
    !Number.isFinite(targetTs)
  ) {
    return null;
  }
  const dt = p2.timestamp - p1.timestamp;
  if (dt === 0) return null;
  const price = p1.value + ((p2.value - p1.value) / dt) * (targetTs - p1.timestamp);
  return Number.isFinite(price) && price > 0 ? price : null;
}

/**
 * Timestamp-space fallback for `proFibChannel` when anchors are older than the loaded candle window.
 */
function evaluateChannelByTimestamp(
  pA: PersistedPoint,
  pB: PersistedPoint,
  pC: PersistedPoint,
  targetTs: number,
  ratios: readonly number[],
  logMode: boolean,
): AlertTargetLevel[] {
  const dt = pB.timestamp - pA.timestamp;
  if (dt === 0 || !Number.isFinite(dt) || !Number.isFinite(targetTs)) return [];
  const useLog = logMode && pA.value > 0 && pB.value > 0 && pC.value > 0;
  const v1 = useLog ? Math.log(pA.value) : pA.value;
  const v2 = useLog ? Math.log(pB.value) : pB.value;
  const v3 = useLog ? Math.log(pC.value) : pC.value;
  const slope = (v2 - v1) / dt;
  const offset = v3 - (v1 + slope * (pC.timestamp - pA.timestamp));
  const out: AlertTargetLevel[] = [];
  for (const r of ratios) {
    if (!Number.isFinite(r)) continue;
    const raw = v1 + slope * (targetTs - pA.timestamp) + r * offset;
    const price = useLog ? Math.exp(raw) : raw;
    if (Number.isFinite(price) && price > 0) {
      out.push({ label: `通道 ${r}`, price });
    }
  }
  return out;
}

/**
 * Resolve all active watchable price levels for a drawing at the current bar.
 * Returns `[]` safely if any anchor cannot be resolved cleanly (zero NaN risk).
 */
export function resolveAlertTargets(
  drawing: PersistedUserDrawing,
  candles: readonly Candle[],
  currentBarIndex: number,
  currentBarTs: number,
): AlertTargetLevel[] {
  const [p0, p1, p2, p3, p4] = drawing.points;
  const cfg = drawing.config;

  switch (drawing.name) {
    case 'horizontalStraightLine':
      return p0 && Number.isFinite(p0.value) && p0.value > 0
        ? [{ label: '水平线', price: p0.value }]
        : [];

    case 'segment':
    case 'rayLine': {
      if (!p0 || !p1) return [];
      // For finite segment, skip if current bar is far outside segment range
      if (drawing.name === 'segment') {
        const minTs = Math.min(p0.timestamp, p1.timestamp);
        const maxTs = Math.max(p0.timestamp, p1.timestamp);
        if (currentBarTs < minTs || currentBarTs > maxTs) return [];
      }
      const price = interpolateLineByTimestamp(p0, p1, currentBarTs);
      return price !== null ? [{ label: drawing.name === 'rayLine' ? '射线' : '趋势线', price }] : [];
    }

    case USER_RECT_OVERLAY: {
      if (!p0 || !p1) return [];
      const hi = Math.max(p0.value, p1.value);
      const lo = Math.min(p0.value, p1.value);
      const out: AlertTargetLevel[] = [];
      if (Number.isFinite(hi) && hi > 0) out.push({ label: '区间上沿', price: hi });
      if (Number.isFinite(lo) && lo > 0 && lo !== hi) out.push({ label: '区间下沿', price: lo });
      return out;
    }

    case 'fibonacciLine':
    case PRO_FIB_RETRACEMENT_OVERLAY: {
      if (!p0 || !p1) return [];
      const res = computeFibRetracement(p0.value, p1.value, {
        preset: cfg?.preset ?? 'classic',
        ratios: cfg?.ratios,
        logMode: cfg?.logMode,
        reverse: cfg?.reverse,
      });
      return res.levels
        .filter((l) => Number.isFinite(l.price) && l.price > 0)
        .map((l) => ({ label: `Fib ${l.label}`, price: l.price }));
    }

    case PRO_FIB_EXTENSION_OVERLAY: {
      if (!p0 || !p1 || !p2) return [];
      const res = computeFibExtension(p0.value, p1.value, p2.value, {
        ratios: cfg?.ratios,
        logMode: cfg?.logMode,
      });
      return res.levels
        .filter((l) => Number.isFinite(l.price) && l.price > 0)
        .map((l) => ({ label: `Ext ${l.label}`, price: l.price }));
    }

    case PRO_FIB_CHANNEL_OVERLAY: {
      if (!p0 || !p1 || !p2) return [];
      const ratios = cfg?.ratios && cfg.ratios.length > 0 ? cfg.ratios : [0, 0.5, 1];
      const i1 = resolveAnchorBarIndex(p0, candles, { allowExtrapolateFromIndex: false });
      const i2 = resolveAnchorBarIndex(p1, candles, { allowExtrapolateFromIndex: false });
      const i3 = resolveAnchorBarIndex(p2, candles, { allowExtrapolateFromIndex: false });
      if (i1 !== null && i2 !== null && i3 !== null && i1 !== i2) {
        const ch = computeFibChannel(
          { index: i1, price: p0.value },
          { index: i2, price: p1.value },
          { index: i3, price: p2.value },
          { ratios, logMode: cfg?.logMode },
        );
        if (!ch.valid) return [];
        const out: AlertTargetLevel[] = [];
        for (const line of ch.lines) {
          const price = line.priceAtIndex(currentBarIndex);
          if (Number.isFinite(price) && price > 0) {
            out.push({ label: `通道 ${line.label}`, price });
          }
        }
        return out;
      }
      // Safe timestamp-space fallback when anchors are older than the loaded candle window
      return evaluateChannelByTimestamp(p0, p1, p2, currentBarTs, ratios, Boolean(cfg?.logMode));
    }

    case POSITION_PLAN_OVERLAY: {
      if (!p0 || !p1 || !p2) return [];
      const out: AlertTargetLevel[] = [];
      if (Number.isFinite(p0.value) && p0.value > 0) out.push({ label: '入场 Entry', price: p0.value });
      if (Number.isFinite(p1.value) && p1.value > 0) out.push({ label: '止盈 TP', price: p1.value });
      if (Number.isFinite(p2.value) && p2.value > 0) out.push({ label: '止损 SL', price: p2.value });
      return out;
    }

    case HARMONIC_ABCD_OVERLAY: {
      return p3 && Number.isFinite(p3.value) && p3.value > 0
        ? [{ label: '谐波 D/PRZ', price: p3.value }]
        : [];
    }

    case HARMONIC_XABCD_OVERLAY: {
      return p4 && Number.isFinite(p4.value) && p4.value > 0
        ? [{ label: '谐波 D/PRZ', price: p4.value }]
        : [];
    }

    case PRO_FRVP_OVERLAY: {
      if (!p0 || !p1 || candles.length === 0) return [];
      const i0 = resolveAnchorBarIndex(p0, candles, { allowExtrapolateFromIndex: false });
      const i1 = resolveAnchorBarIndex(p1, candles, { allowExtrapolateFromIndex: false });
      if (i0 === null || i1 === null) return [];
      const prof = getCachedVolumeProfile(drawing.id, candles, i0, i1, {
        rowCount: cfg?.rowCount ?? DEFAULT_FRVP_ROW_COUNT,
        valueAreaPct: cfg?.valueAreaPct ?? DEFAULT_FRVP_VALUE_AREA_PCT,
      });
      if (!prof.valid) return [];
      const out: AlertTargetLevel[] = [];
      if (prof.pocPrice > 0) out.push({ label: 'FRVP POC', price: prof.pocPrice });
      if (prof.vahPrice > 0) out.push({ label: 'FRVP VAH', price: prof.vahPrice });
      if (prof.valPrice > 0) out.push({ label: 'FRVP VAL', price: prof.valPrice });
      return out;
    }

    case ANCHORED_VWAP_OVERLAY: {
      if (!p0 || candles.length === 0) return [];
      const anchorIdx = resolveAnchorBarIndex(p0, candles, { allowExtrapolateFromIndex: false });
      if (anchorIdx === null) return [];
      const series = getCachedAnchoredVwap(drawing.id, candles, anchorIdx, {
        stdevMultipliers: cfg?.vwapMultipliers ?? [1, 2],
      });
      const tail = series.at(-1);
      return tail && Number.isFinite(tail.vwap) && tail.vwap > 0
        ? [{ label: 'AVWAP', price: tail.vwap }]
        : [];
    }

    case PRO_ZONE_BOX_OVERLAY: {
      if (!p0 || !p1) return [];
      const hi = Math.max(p0.value, p1.value);
      const lo = Math.min(p0.value, p1.value);
      const label = (cfg?.text ?? '').trim();
      const prefix = label ? `${label} ` : '供需区 ';
      const out: AlertTargetLevel[] = [];
      if (Number.isFinite(hi) && hi > 0) out.push({ label: `${prefix}上沿`, price: hi });
      if (Number.isFinite(lo) && lo > 0 && lo !== hi) out.push({ label: `${prefix}下沿`, price: lo });
      return out;
    }

    case HORIZONTAL_RAY_OVERLAY: {
      if (!p0 || !Number.isFinite(p0.value) || p0.value <= 0) return [];
      if (currentBarTs < p0.timestamp) return [];
      const note = (cfg?.text ?? '').trim();
      return [{ label: note || '水平射线', price: p0.value }];
    }

    default:
      return [];
  }
}

export function detectCrossing(
  prevPrice: number,
  currPrice: number,
  targetPrice: number,
  condition: AlertCondition,
): 'up' | 'down' | null {
  if (
    !Number.isFinite(prevPrice) ||
    !Number.isFinite(currPrice) ||
    !Number.isFinite(targetPrice) ||
    prevPrice === currPrice
  ) {
    return null;
  }
  const crossedUp = prevPrice < targetPrice && currPrice >= targetPrice;
  const crossedDown = prevPrice > targetPrice && currPrice <= targetPrice;

  if (condition === 'cross_up') return crossedUp ? 'up' : null;
  if (condition === 'cross_down') return crossedDown ? 'down' : null;
  if (crossedUp) return 'up';
  if (crossedDown) return 'down';
  return null;
}

/**
 * Evaluate all enabled drawing alerts against a live price tick.
 * Strictly ignores ticks when `prevPrice` is null/non-finite (never fires on initial load).
 */
export function evaluateDrawingAlerts(params: {
  drawings: readonly PersistedUserDrawing[];
  prevPrice: number | null;
  currPrice: number;
  currentBarTs: number;
  currentBarIndex: number;
  candles: readonly Candle[];
  now?: number;
}): TriggeredAlertEvent[] {
  const { drawings, prevPrice, currPrice, currentBarTs, currentBarIndex, candles } = params;
  if (
    prevPrice === null ||
    !Number.isFinite(prevPrice) ||
    !Number.isFinite(currPrice) ||
    prevPrice === currPrice
  ) {
    return [];
  }

  const now = params.now ?? Date.now();
  const events: TriggeredAlertEvent[] = [];

  for (const d of drawings) {
    const alert = d.config?.alert;
    if (!alert?.enabled) continue;

    // Anti-spam check
    if (alert.triggerMode === 'once_per_bar' && alert.lastTriggeredBarTs === currentBarTs) {
      continue;
    }

    const targets = resolveAlertTargets(d, candles, currentBarIndex, currentBarTs);
    if (targets.length === 0) continue;

    for (const target of targets) {
      const dir = detectCrossing(prevPrice, currPrice, target.price, alert.condition);
      if (!dir) continue;

      const alertPatch: Partial<DrawingAlertConfig> =
        alert.triggerMode === 'once'
          ? { enabled: false, triggeredAt: now, lastTriggeredBarTs: currentBarTs }
          : { triggeredAt: now, lastTriggeredBarTs: currentBarTs };

      events.push({
        id: `${d.id}-${now}-${Math.round(target.price * 100)}`,
        drawingId: d.id,
        drawingName: d.name,
        levelLabel: target.label,
        targetPrice: target.price,
        hitPrice: currPrice,
        prevPrice,
        direction: dir,
        triggeredAt: now,
        barTimestamp: currentBarTs,
        soundEnabled: Boolean(alert.soundEnabled),
        note: alert.note,
        alertPatch,
      });
      // Fire at most one alert per drawing per tick (avoid bursting multiple Fib lines simultaneously)
      break;
    }
  }

  return events;
}

/** Zero-dependency subtle Web Audio chime (gracefully ignores autoplay blocks). */
export function playAlertChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 500);
  } catch {
    /* autoplay blocked or unsupported */
  }
}
