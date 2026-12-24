import {
  ANCHORED_VWAP_OVERLAY,
  DEFAULT_ACCOUNT_SIZE,
  DEFAULT_RISK_PCT,
  defaultDrawingConfig,
  HARMONIC_ABCD_OVERLAY,
  HARMONIC_XABCD_OVERLAY,
  HORIZONTAL_RAY_OVERLAY,
  MEASURE_BOX_OVERLAY,
  PATH_DRAWING_OVERLAY,
  POSITION_PLAN_OVERLAY,
  PRO_FIB_CHANNEL_OVERLAY,
  PRO_FIB_EXTENSION_OVERLAY,
  PRO_FIB_RETRACEMENT_OVERLAY,
  PRO_FIB_TIME_ZONE_OVERLAY,
  PRO_FRVP_OVERLAY,
  PRO_ZONE_BOX_OVERLAY,
  TEXT_CALLOUT_OVERLAY,
  USER_RECT_OVERLAY,
  type DrawingConfig,
  type DrawingToolId,
  type RiskSizingDefaults,
  type UserOverlayKind,
} from './constants';
import {
  computeFibChannel,
  computeFibExtension,
  computeFibRetracement,
  computeFibTimeZones,
  computeMeasureStats,
  computePositionPlan,
  KEY_FIB_SUMMARY_RATIOS,
  resolveAnchorBarIndex,
  type FibLevel,
  type MagnetMode,
  type PositionPlanMetrics,
} from './fibonacciMath';
import { analyzeHarmonicABCD, analyzeHarmonicXABCD } from './harmonicMath';
import {
  DEFAULT_FRVP_ROW_COUNT,
  DEFAULT_FRVP_VALUE_AREA_PCT,
  getCachedAnchoredVwap,
  getCachedVolumeProfile,
} from './volumeProfileMath';
import type { Candle, MarketType } from '../types';

export const USER_DRAWINGS_STORAGE_KEY = 'ai-chart-studio-drawings-v1';
export const MAGNET_MODE_STORAGE_KEY = 'ai-chart-studio-magnet-mode-v1';
export const RISK_DEFAULTS_STORAGE_KEY = 'ai-chart-studio-risk-defaults-v1';
export const STAY_IN_DRAWING_STORAGE_KEY = 'ai-chart-studio-stay-drawing-v1';
export const FAVORITE_TOOLS_STORAGE_KEY = 'ai-chart-studio-favorite-tools-v1';
export const FAVORITES_BAR_POS_STORAGE_KEY = 'ai-chart-studio-favorites-pos-v1';
export const FAVORITES_COLLAPSED_STORAGE_KEY = 'ai-chart-studio-favorites-collapsed-v1';

export interface PersistedPoint {
  timestamp: number;
  value: number;
}

export interface PersistedUserDrawing {
  id: string;
  name: UserOverlayKind;
  points: PersistedPoint[];
  config?: DrawingConfig;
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
  config?: DrawingConfig;
  projection?: TrendlineProjection | null;
  fibLevels?: { level: string; price: number }[];
  fibMeta?: { logMode: boolean; reverse: boolean; kind: 'retracement' | 'extension' };
  channelSummary?: { low: number; mid: number | null; high: number; logMode: boolean };
  timeZoneSummary?: { nextFutureBars: number | null; count: number };
  harmonicSummary?: {
    pattern: string | null;
    direction: 'bullish' | 'bearish';
    przPrice: number;
    ratios: Array<{ label: string; value: number }>;
  };
  frvpSummary?: { poc: number; vah: number; val: number };
  avwapSummary?: { price: number; diffPct: number | null };
  zoneSummary?: { label: string; low: number; high: number; side?: 'demand' | 'supply' };
  rayNote?: string;
  positionPlan?: PositionPlanMetrics;
  measureStats?: { priceDiffPct: number | null; barCount: number; durationMs: number };
  rangeBounds?: { low: number; high: number; spanPct: number };
}

export function drawingStorageKey(market: MarketType, symbol: string): string {
  return `${market}:${symbol.toUpperCase()}`;
}

/**
 * Normalize persisted drawing records so legacy drawings without `config`
 * (including old `fibonacciLine`) load seamlessly with sensible defaults.
 */
export function normalizePersistedDrawing(raw: PersistedUserDrawing): PersistedUserDrawing {
  const inferredSide =
    raw.name === POSITION_PLAN_OVERLAY
      ? raw.config?.side ?? ((raw.points[1]?.value ?? 0) < (raw.points[0]?.value ?? 0) ? 'short' : 'long')
      : undefined;
  const baseCfg = defaultDrawingConfig(raw.name, inferredSide);
  const merged: DrawingConfig = {
    ...baseCfg,
    ...(raw.config ?? {}),
    visibility: raw.config?.visibility ? { ...raw.config.visibility } : baseCfg.visibility,
    ...(raw.config?.alert ? { alert: { ...raw.config.alert } } : {}),
  };
  if (Array.isArray(raw.config?.ratios) && raw.config.ratios.length > 0) {
    merged.ratios = raw.config.ratios.filter((r) => typeof r === 'number' && Number.isFinite(r));
  }
  if (Array.isArray(raw.config?.timeSequence) && raw.config.timeSequence.length > 0) {
    merged.timeSequence = raw.config.timeSequence.filter((r) => typeof r === 'number' && Number.isFinite(r));
  }
  return {
    ...raw,
    config: merged,
  };
}

function cloneDrawing(d: PersistedUserDrawing): PersistedUserDrawing {
  return {
    ...d,
    points: d.points.map((p) => ({ ...p })),
    config: d.config
      ? {
          ...d.config,
          ...(d.config.ratios ? { ratios: [...d.config.ratios] } : {}),
          ...(d.config.timeSequence ? { timeSequence: [...d.config.timeSequence] } : {}),
          ...(d.config.visibility
            ? {
                visibility: {
                  ...d.config.visibility,
                  ...(d.config.visibility.timeframes
                    ? { timeframes: [...d.config.visibility.timeframes] }
                    : {}),
                },
              }
            : {}),
          ...(d.config.alert ? { alert: { ...d.config.alert } } : {}),
        }
      : undefined,
  };
}

// SSR / Node fallbacks
const memoryFallback = new Map<string, PersistedUserDrawing[]>();
let memoryMagnetMode: MagnetMode = 'off';
let memoryRiskDefaults: RiskSizingDefaults = {
  accountSize: DEFAULT_ACCOUNT_SIZE,
  riskPct: DEFAULT_RISK_PCT,
};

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
  if (!Array.isArray(list)) return [];
  return list
    .filter((d): d is PersistedUserDrawing => Boolean(d && typeof d.id === 'string' && typeof d.name === 'string' && Array.isArray(d.points)))
    .map(normalizePersistedDrawing);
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
    all[key] = drawings.map(cloneDrawing);
  }
  writeAllMap(all);
}

/**
 * Store-as-Source-of-Truth patch API: insert or replace ONE drawing by ID
 * without disturbing drawings currently hidden on the active timeframe.
 */
export function upsertUserDrawing(
  market: MarketType,
  symbol: string,
  drawing: PersistedUserDrawing,
): PersistedUserDrawing[] {
  const current = loadUserDrawings(market, symbol);
  const idx = current.findIndex((d) => d.id === drawing.id);
  const next =
    idx >= 0
      ? current.map((d, i) => (i === idx ? cloneDrawing(drawing) : d))
      : [...current, cloneDrawing(drawing)];
  saveUserDrawings(market, symbol, next);
  return next;
}

/**
 * Patch a single drawing's `config` (including `alert` / `visibility`) or `points` by ID.
 * Strictly preserves all other stored drawings (including those hidden by timeframe visibility).
 */
export function patchUserDrawingById(
  market: MarketType,
  symbol: string,
  id: string,
  patch: {
    points?: PersistedPoint[];
    configPatch?: Partial<DrawingConfig>;
    alertPatch?: Partial<NonNullable<DrawingConfig['alert']>>;
  },
): PersistedUserDrawing[] {
  const current = loadUserDrawings(market, symbol);
  const now = Date.now();
  let changed = false;
  const next = current.map((d) => {
    if (d.id !== id) return d;
    changed = true;
    const prevCfg = d.config ?? defaultDrawingConfig(d.name);
    const nextCfg: DrawingConfig = {
      ...prevCfg,
      ...(patch.configPatch ?? {}),
    };
    if (patch.alertPatch) {
      nextCfg.alert = {
        enabled: false,
        condition: 'cross_either',
        triggerMode: 'once_per_bar',
        ...(prevCfg.alert ?? {}),
        ...patch.alertPatch,
      };
    }
    return {
      ...d,
      points: patch.points ? patch.points.map((p) => ({ ...p })) : d.points,
      config: nextCfg,
      updatedAt: now,
    };
  });
  if (changed) saveUserDrawings(market, symbol, next);
  return next;
}

/**
 * Remove a single drawing by ID without disturbing drawings hidden on other timeframes.
 */
export function removeUserDrawingById(
  market: MarketType,
  symbol: string,
  id: string,
): PersistedUserDrawing[] {
  const current = loadUserDrawings(market, symbol);
  const next = current.filter((d) => d.id !== id);
  if (next.length !== current.length) {
    saveUserDrawings(market, symbol, next);
  }
  return next;
}

/**
 * Batch-remove multiple drawings by ID (used by ObjectTreePanel) while preserving all others.
 */
export function removeUserDrawingsByIds(
  market: MarketType,
  symbol: string,
  ids: readonly string[],
): PersistedUserDrawing[] {
  if (ids.length === 0) return loadUserDrawings(market, symbol);
  const drop = new Set(ids);
  const current = loadUserDrawings(market, symbol);
  const next = current.filter((d) => !drop.has(d.id));
  if (next.length !== current.length) {
    saveUserDrawings(market, symbol, next);
  }
  return next;
}

/**
 * Deep-clone a persisted drawing with a fresh ID, optional offset, unlocked/visible state,
 * and disabled alert copy so cloning never duplicates live alert spam.
 */
export function clonePersistedDrawing(
  src: PersistedUserDrawing,
  options?: {
    id?: string;
    offsetPrice?: number;
    offsetTimeMs?: number;
    now?: number;
  },
): PersistedUserDrawing {
  const now = options?.now ?? Date.now();
  const offsetPrice = options?.offsetPrice ?? 0;
  const offsetTimeMs = options?.offsetTimeMs ?? 0;
  const cloned = cloneDrawing(src);
  const nextId = options?.id ?? `clone_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  return {
    ...cloned,
    id: nextId,
    points: cloned.points.map((p) => ({
      timestamp: p.timestamp > 0 ? p.timestamp + offsetTimeMs : p.timestamp,
      value: Number.isFinite(p.value + offsetPrice) && p.value + offsetPrice > 0 ? p.value + offsetPrice : p.value,
    })),
    config: {
      ...(cloned.config ?? defaultDrawingConfig(cloned.name)),
      locked: false,
      hidden: false,
      ...(cloned.config?.alert
        ? {
            alert: {
              ...cloned.config.alert,
              enabled: false,
              triggeredAt: undefined,
              lastTriggeredBarTs: undefined,
            },
          }
        : {}),
    },
    createdAt: now,
    updatedAt: now,
  };
}

let memoryStayInDrawing = false;
let memoryFavoriteTools: DrawingToolId[] = [];
let memoryFavoritesBarPos: { x: number; y: number } | null = null;
let memoryFavoritesCollapsed = false;

export function loadStayInDrawingMode(): boolean {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return memoryStayInDrawing;
  }
  try {
    return window.localStorage.getItem(STAY_IN_DRAWING_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveStayInDrawingMode(enabled: boolean): void {
  memoryStayInDrawing = enabled;
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    window.localStorage.setItem(STAY_IN_DRAWING_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    /* ignore */
  }
}

export function loadFavoriteTools(): DrawingToolId[] {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return [...memoryFavoriteTools];
  }
  try {
    const raw = window.localStorage.getItem(FAVORITE_TOOLS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((x): x is DrawingToolId => typeof x === 'string' && x !== 'pointer')
      : [];
  } catch {
    return [];
  }
}

export function saveFavoriteTools(tools: readonly DrawingToolId[]): void {
  const unique = Array.from(new Set(tools.filter((t) => t !== 'pointer')));
  memoryFavoriteTools = unique;
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    if (unique.length === 0) window.localStorage.removeItem(FAVORITE_TOOLS_STORAGE_KEY);
    else window.localStorage.setItem(FAVORITE_TOOLS_STORAGE_KEY, JSON.stringify(unique));
  } catch {
    /* ignore */
  }
}

export function loadFavoritesBarPos(): { x: number; y: number } | null {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return memoryFavoritesBarPos ? { ...memoryFavoritesBarPos } : null;
  }
  try {
    const raw = window.localStorage.getItem(FAVORITES_BAR_POS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
    if (typeof parsed.x === 'number' && Number.isFinite(parsed.x) && typeof parsed.y === 'number' && Number.isFinite(parsed.y)) {
      return { x: parsed.x, y: parsed.y };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveFavoritesBarPos(pos: { x: number; y: number } | null): void {
  memoryFavoritesBarPos = pos ? { ...pos } : null;
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    if (!pos) window.localStorage.removeItem(FAVORITES_BAR_POS_STORAGE_KEY);
    else window.localStorage.setItem(FAVORITES_BAR_POS_STORAGE_KEY, JSON.stringify(pos));
  } catch {
    /* ignore */
  }
}

export function loadFavoritesCollapsed(): boolean {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return memoryFavoritesCollapsed;
  }
  try {
    return window.localStorage.getItem(FAVORITES_COLLAPSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveFavoritesCollapsed(collapsed: boolean): void {
  memoryFavoritesCollapsed = collapsed;
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    window.localStorage.setItem(FAVORITES_COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    /* ignore */
  }
}

export function loadMagnetMode(): MagnetMode {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return memoryMagnetMode;
  }
  try {
    const raw = window.localStorage.getItem(MAGNET_MODE_STORAGE_KEY);
    if (raw === 'off' || raw === 'weak' || raw === 'strong') return raw;
  } catch {
    /* ignore */
  }
  return 'off';
}

export function saveMagnetMode(mode: MagnetMode): void {
  memoryMagnetMode = mode;
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    window.localStorage.setItem(MAGNET_MODE_STORAGE_KEY, mode);
  } catch {
    /* ignore */
  }
}

export function loadRiskDefaults(): RiskSizingDefaults {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return { ...memoryRiskDefaults };
  }
  try {
    const raw = window.localStorage.getItem(RISK_DEFAULTS_STORAGE_KEY);
    if (!raw) return { accountSize: DEFAULT_ACCOUNT_SIZE, riskPct: DEFAULT_RISK_PCT };
    const parsed = JSON.parse(raw) as Partial<RiskSizingDefaults>;
    return {
      accountSize:
        typeof parsed.accountSize === 'number' && Number.isFinite(parsed.accountSize) && parsed.accountSize > 0
          ? parsed.accountSize
          : DEFAULT_ACCOUNT_SIZE,
      riskPct:
        typeof parsed.riskPct === 'number' && Number.isFinite(parsed.riskPct) && parsed.riskPct > 0
          ? parsed.riskPct
          : DEFAULT_RISK_PCT,
    };
  } catch {
    return { accountSize: DEFAULT_ACCOUNT_SIZE, riskPct: DEFAULT_RISK_PCT };
  }
}

export function saveRiskDefaults(defaults: Partial<RiskSizingDefaults>): void {
  const prev = loadRiskDefaults();
  const next: RiskSizingDefaults = {
    accountSize:
      typeof defaults.accountSize === 'number' && Number.isFinite(defaults.accountSize) && defaults.accountSize > 0
        ? defaults.accountSize
        : prev.accountSize,
    riskPct:
      typeof defaults.riskPct === 'number' && Number.isFinite(defaults.riskPct) && defaults.riskPct > 0
        ? defaults.riskPct
        : prev.riskPct,
  };
  memoryRiskDefaults = next;
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    window.localStorage.setItem(RISK_DEFAULTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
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
 * Backwards-compatible helper: computes key Fibonacci retracement levels (0.382 / 0.5 / 0.618).
 */
export function computeFibLevels(p1: PersistedPoint, p2: PersistedPoint): { level: string; price: number }[] {
  const { levels } = computeFibRetracement(p1.value, p2.value, { ratios: [0.382, 0.5, 0.618] });
  return levels.map((f) => ({ level: f.label, price: f.price }));
}

function pickSummaryFibLevels(levels: FibLevel[]): { level: string; price: number }[] {
  const filtered = levels.filter((l) => KEY_FIB_SUMMARY_RATIOS.has(Number(l.ratio.toFixed(3))));
  const chosen = filtered.length > 0 ? filtered : levels;
  return chosen.slice(0, 7).map((l) => ({ level: l.label, price: l.price }));
}

const KIND_LABELS: Record<UserOverlayKind, string> = {
  horizontalStraightLine: '手绘水平线',
  segment: '手绘趋势线段',
  rayLine: '手绘趋势射线',
  [USER_RECT_OVERLAY]: '手绘价格区间',
  fibonacciLine: '手绘斐波那契',
  [PRO_FIB_RETRACEMENT_OVERLAY]: '专业斐波那契回撤',
  [PRO_FIB_EXTENSION_OVERLAY]: '斐波那契趋势扩展',
  [PRO_FIB_CHANNEL_OVERLAY]: '斐波那契通道',
  [PRO_FIB_TIME_ZONE_OVERLAY]: '斐波那契时间周期',
  [HARMONIC_ABCD_OVERLAY]: '谐波 ABCD',
  [HARMONIC_XABCD_OVERLAY]: '谐波 XABCD',
  [PRO_FRVP_OVERLAY]: '固定范围成交量分布',
  [ANCHORED_VWAP_OVERLAY]: '锚定VWAP',
  [PRO_ZONE_BOX_OVERLAY]: '增强供需区',
  [HORIZONTAL_RAY_OVERLAY]: '水平射线',
  [PATH_DRAWING_OVERLAY]: '路径推演',
  [TEXT_CALLOUT_OVERLAY]: '文本批注',
  [POSITION_PLAN_OVERLAY]: '盈亏比推演箱',
  [MEASURE_BOX_OVERLAY]: '价格时间测量尺',
};

export function drawingKindLabel(name: UserOverlayKind, side?: 'long' | 'short'): string {
  if (name === POSITION_PLAN_OVERLAY) return side === 'short' ? '空头推演箱' : '多头推演箱';
  return KIND_LABELS[name] ?? name;
}

export function describeUserDrawing(
  drawing: PersistedUserDrawing,
  latestCandle?: Candle | null,
  candles?: readonly Candle[],
): UserDrawingDescription {
  const cfg = drawing.config;
  const base: UserDrawingDescription = {
    id: drawing.id,
    name: drawing.name,
    kindLabel: drawingKindLabel(drawing.name, cfg?.side),
    points: drawing.points,
    config: cfg,
  };

  const [p1, p2, p3, p4, p5] = drawing.points;
  const bars = candles ?? [];
  const lastIdx = bars.length > 0 ? bars.length - 1 : 0;

  if ((drawing.name === 'segment' || drawing.name === 'rayLine') && p1 && p2 && latestCandle) {
    base.projection = projectTrendlinePrice(p1, p2, latestCandle.timestamp, latestCandle.close);
  } else if (drawing.name === 'fibonacciLine' && p1 && p2) {
    base.fibLevels = computeFibLevels(p1, p2);
    base.fibMeta = { logMode: false, reverse: false, kind: 'retracement' };
  } else if (drawing.name === PRO_FIB_RETRACEMENT_OVERLAY && p1 && p2) {
    const res = computeFibRetracement(p1.value, p2.value, {
      preset: cfg?.preset ?? 'classic',
      ratios: cfg?.ratios,
      logMode: cfg?.logMode,
      reverse: cfg?.reverse,
    });
    base.fibLevels = pickSummaryFibLevels(res.levels);
    base.fibMeta = { logMode: res.usedLogMode, reverse: Boolean(cfg?.reverse), kind: 'retracement' };
  } else if (drawing.name === PRO_FIB_EXTENSION_OVERLAY && p1 && p2 && p3) {
    const res = computeFibExtension(p1.value, p2.value, p3.value, {
      ratios: cfg?.ratios,
      logMode: cfg?.logMode,
    });
    base.fibLevels = pickSummaryFibLevels(res.levels);
    base.fibMeta = { logMode: res.usedLogMode, reverse: false, kind: 'extension' };
  } else if (drawing.name === PRO_FIB_CHANNEL_OVERLAY && p1 && p2 && p3 && bars.length > 0) {
    const i1 = resolveAnchorBarIndex(p1, bars, { allowExtrapolateFromIndex: false });
    const i2 = resolveAnchorBarIndex(p2, bars, { allowExtrapolateFromIndex: false });
    const i3 = resolveAnchorBarIndex(p3, bars, { allowExtrapolateFromIndex: false });
    if (i1 !== null && i2 !== null && i3 !== null && i1 !== i2) {
      const ch = computeFibChannel(
        { index: i1, price: p1.value },
        { index: i2, price: p2.value },
        { index: i3, price: p3.value },
        { preset: cfg?.channelPreset, ratios: cfg?.ratios, logMode: cfg?.logMode },
      );
      if (ch.valid) {
        const b0 = ch.priceAt(lastIdx, 0);
        const b1 = ch.priceAt(lastIdx, 1);
        const mid = ch.priceAt(lastIdx, 0.5);
        if (b0 !== null && b1 !== null) {
          base.channelSummary = {
            low: Math.min(b0, b1),
            high: Math.max(b0, b1),
            mid,
            logMode: ch.usedLogMode,
          };
        }
      }
    }
  } else if (drawing.name === PRO_FIB_TIME_ZONE_OVERLAY && p1 && p2 && bars.length > 0) {
    const i1 = resolveAnchorBarIndex(p1, bars, { allowExtrapolateFromIndex: false });
    const i2 = resolveAnchorBarIndex(p2, bars, { allowExtrapolateFromIndex: false });
    if (i1 !== null && i2 !== null && i1 !== i2) {
      const marks = computeFibTimeZones(i1, i2, {
        sequence: cfg?.timeSequence,
        lastBarIndex: lastIdx,
      });
      const nextFuture = marks.find((m) => m.isFuture);
      base.timeZoneSummary = {
        nextFutureBars: nextFuture ? Math.round(nextFuture.barIndex - lastIdx) : null,
        count: marks.length,
      };
    }
  } else if (drawing.name === HARMONIC_ABCD_OVERLAY && p1 && p2 && p3 && p4) {
    const res = analyzeHarmonicABCD([p1, p2, p3, p4]);
    if (res.valid) {
      base.harmonicSummary = {
        pattern: res.pattern,
        direction: res.direction,
        przPrice: res.przPrice,
        ratios: res.ratios.map((r) => ({ label: r.label, value: r.value })),
      };
    }
  } else if (drawing.name === HARMONIC_XABCD_OVERLAY && p1 && p2 && p3 && p4 && p5) {
    const res = analyzeHarmonicXABCD([p1, p2, p3, p4, p5]);
    if (res.valid) {
      base.harmonicSummary = {
        pattern: res.pattern,
        direction: res.direction,
        przPrice: res.przPrice,
        ratios: res.ratios.map((r) => ({ label: r.label, value: r.value })),
      };
    }
  } else if (drawing.name === PRO_FRVP_OVERLAY && p1 && p2 && bars.length > 0) {
    const i0 = resolveAnchorBarIndex(p1, bars, { allowExtrapolateFromIndex: false });
    const i1 = resolveAnchorBarIndex(p2, bars, { allowExtrapolateFromIndex: false });
    if (i0 !== null && i1 !== null) {
      const prof = getCachedVolumeProfile(drawing.id, bars, i0, i1, {
        rowCount: cfg?.rowCount ?? DEFAULT_FRVP_ROW_COUNT,
        valueAreaPct: cfg?.valueAreaPct ?? DEFAULT_FRVP_VALUE_AREA_PCT,
      });
      if (prof.valid) {
        base.frvpSummary = {
          poc: prof.pocPrice,
          vah: prof.vahPrice,
          val: prof.valPrice,
        };
      }
    }
  } else if (drawing.name === ANCHORED_VWAP_OVERLAY && p1 && bars.length > 0) {
    const idx = resolveAnchorBarIndex(p1, bars, { allowExtrapolateFromIndex: false });
    if (idx !== null) {
      const series = getCachedAnchoredVwap(drawing.id, bars, idx, {
        stdevMultipliers: cfg?.vwapMultipliers ?? [1, 2],
      });
      const tail = series.at(-1);
      if (tail && Number.isFinite(tail.vwap) && tail.vwap > 0) {
        const diffPct =
          latestCandle && Number.isFinite(latestCandle.close) && latestCandle.close > 0
            ? Number((((latestCandle.close - tail.vwap) / tail.vwap) * 100).toFixed(2))
            : null;
        base.avwapSummary = { price: tail.vwap, diffPct };
      }
    }
  } else if (drawing.name === PRO_ZONE_BOX_OVERLAY && p1 && p2) {
    const low = Math.min(p1.value, p2.value);
    const high = Math.max(p1.value, p2.value);
    base.zoneSummary = {
      label: (cfg?.text ?? '').trim() || (cfg?.zoneSide === 'supply' ? '供应区' : '需求区'),
      low,
      high,
      side: cfg?.zoneSide,
    };
  } else if (drawing.name === HORIZONTAL_RAY_OVERLAY && p1) {
    base.rayNote = (cfg?.text ?? '').trim() || undefined;
  } else if (drawing.name === POSITION_PLAN_OVERLAY && p1 && p2 && p3) {
    const side = cfg?.side ?? (p2.value < p1.value ? 'short' : 'long');
    base.positionPlan = computePositionPlan({
      side,
      entry: p1.value,
      takeProfit: p2.value,
      stopLoss: p3.value,
      accountSize: cfg?.accountSize,
      riskPct: cfg?.riskPct,
    });
  } else if (drawing.name === MEASURE_BOX_OVERLAY && p1 && p2) {
    const stats = computeMeasureStats(p1, p2, bars);
    base.measureStats = {
      priceDiffPct: stats.priceDiffPct,
      barCount: stats.barCount,
      durationMs: stats.durationMs,
    };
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
