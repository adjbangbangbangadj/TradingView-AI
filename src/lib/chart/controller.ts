import type { Chart, KLineData, Overlay } from 'klinecharts';
import {
  AI_GROUP_ID,
  AI_LINE_OVERLAY,
  AI_RANGE_OVERLAY,
  BACKTEST_GROUP_ID,
  BACKTEST_SIGNAL_OVERLAY,
  defaultDrawingConfig,
  EDITABLE_AI_OVERLAY_NAMES,
  HARMONIC_ABCD_OVERLAY,
  HARMONIC_XABCD_OVERLAY,
  HORIZONTAL_RAY_OVERLAY,
  ANCHORED_VWAP_OVERLAY,
  MAGNET_MODE_TO_KLINE,
  PATH_DRAWING_OVERLAY,
  POSITION_PLAN_OVERLAY,
  PRO_FIB_CHANNEL_OVERLAY,
  PRO_FIB_EXTENSION_OVERLAY,
  PRO_FIB_RETRACEMENT_OVERLAY,
  PRO_FRVP_OVERLAY,
  PRO_ZONE_BOX_OVERLAY,
  TEXT_CALLOUT_OVERLAY,
  TOOL_TO_OVERLAY,
  USER_GROUP_ID,
  USER_OVERLAY_NAMES,
  type AiOverlayExtend,
  type BacktestSignalExtend,
  type DrawingConfig,
  type DrawingExtendData,
  type DrawingToolId,
  type UserOverlayKind,
} from './constants';
import {
  deleteCustomIndicatorSeries,
  setCustomIndicatorSeries,
  toChartIndicatorName,
} from './customIndicatorCache';
import {
  computeFibChannel,
  computeFibExtension,
  computeFibRetracement,
  FIB_CHANNEL_PRESETS,
  FIB_PRESETS,
  resolveAnchorBarIndex,
  type FibChannelPresetId,
  type FibPresetId,
  type MagnetMode,
  type PositionSide,
} from './fibonacciMath';
import {
  guardDynamicIndicatorLabel,
  guardPositionPlan,
  guardPrice,
  type ToolReceipt,
} from './priceGuard';
import {
  clonePersistedDrawing,
  loadRiskDefaults,
  saveRiskDefaults,
  type PersistedPoint,
  type PersistedUserDrawing,
} from './userDrawings';
import { isDrawingVisibleOnTimeframe } from './visibility';
import { clearVolumeProfileCaches, deduplicatePathPoints } from './volumeProfileMath';
import { isTimeframeSupported } from '../market/catalog';
import type { OverlaySummary } from '../ai/contextSerializer';
import type { CustomIndicatorDef, CustomIndicatorSeriesMap } from '../sandbox/types';
import type { Candle, MarketType, Timeframe } from '../types';

export type { ToolReceipt };

export const INDICATOR_NAMES = ['EMA', 'MA', 'RSI', 'MACD', 'BOLL', 'VOL'] as const;
export type IndicatorName = (typeof INDICATOR_NAMES)[number];

export const MAIN_PANE_ID = 'candle_pane';
const MAIN_DEFAULT: ReadonlySet<IndicatorName> = new Set(['EMA', 'MA', 'BOLL']);

export interface DrawHLineArgs {
  price: number;
  label: string;
  color?: string;
  style?: 'solid' | 'dashed';
}
export interface DrawRangeArgs {
  startPrice: number;
  endPrice: number;
  label: string;
  color?: string;
}
export interface DrawFibRetracementArgs {
  startTimestamp: number;
  startPrice: number;
  endTimestamp: number;
  endPrice: number;
  preset?: FibPresetId;
  logMode?: boolean;
  reverse?: boolean;
  extendRight?: boolean;
  label?: string;
}
export interface DrawFibExtensionArgs {
  pointA: { timestamp: number; price: number };
  pointB: { timestamp: number; price: number };
  pointC: { timestamp: number; price: number };
  logMode?: boolean;
  extendRight?: boolean;
  label?: string;
}
export interface DrawFibChannelArgs {
  pointA: { timestamp: number; price: number };
  pointB: { timestamp: number; price: number };
  pointC: { timestamp: number; price: number };
  preset?: FibChannelPresetId;
  logMode?: boolean;
  extendLeft?: boolean;
  extendRight?: boolean;
  label?: string;
}
export interface DrawPositionPlanArgs {
  side: PositionSide;
  entryTimestamp: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  endTimestamp?: number;
  label?: string;
}
export interface AddIndicatorArgs {
  name: IndicatorName;
  params?: number[];
  pane?: 'main' | 'sub';
}

export interface BacktestSignalMarker {
  timestamp: number;
  price: number;
  side: 'BUY' | 'SELL';
  label: string;
}

export interface SelectedOverlaySnapshot {
  id: string;
  name: UserOverlayKind;
  groupId: string;
  points: PersistedPoint[];
  config: DrawingConfig;
  locked: boolean;
  hidden: boolean;
  label?: string;
}

export interface ChartController {
  drawHorizontalLine(a: DrawHLineArgs): ToolReceipt;
  drawPriceRange(a: DrawRangeArgs): ToolReceipt;
  drawFibRetracement(a: DrawFibRetracementArgs): ToolReceipt;
  drawFibExtension(a: DrawFibExtensionArgs): ToolReceipt;
  drawFibChannel(a: DrawFibChannelArgs): ToolReceipt;
  drawPositionPlan(a: DrawPositionPlanArgs): ToolReceipt;
  addIndicator(a: AddIndicatorArgs): ToolReceipt;
  removeIndicator(name: IndicatorName): ToolReceipt;
  hasIndicator(name: IndicatorName): boolean;
  switchTimeframe(a: { timeframe: Timeframe }): Promise<ToolReceipt>;
  clearAiDrawings(): ToolReceipt;
  removeAiOverlayById(id: string): ToolReceipt;
  listOverlays(): OverlaySummary[];
  getCandles(): Candle[];
  // Manual user drawing controls (strictly groupId: 'user_overlay')
  startUserDrawing(tool: Exclude<DrawingToolId, 'pointer'>): string | null;
  cancelPendingDrawing(): void;
  finishPendingDrawing(): boolean;
  clearSelection(): void;
  setMagnetMode(mode: MagnetMode): void;
  getSelectedOverlay(): SelectedOverlaySnapshot | null;
  selectOverlayById(id: string): boolean;
  updateOverlayConfig(id: string, patch: Partial<DrawingConfig>): boolean;
  updateOverlayPoints(id: string, points: readonly PersistedPoint[]): ToolReceipt;
  cloneOverlay(id: string, options?: { offsetPrice?: number; offsetTimeMs?: number }): ToolReceipt;
  setOverlayHidden(id: string, hidden: boolean): boolean;
  setOverlayLocked(id: string, locked: boolean): boolean;
  setOverlayName(id: string, name: string): boolean;
  promoteAiOverlayToUser(id: string): ToolReceipt;
  deleteSelectedUserOverlay(options?: { force?: boolean }): ToolReceipt;
  deleteUserOverlayById(id: string, options?: { force?: boolean }): ToolReceipt;
  deleteUserOverlaysByIds(ids: readonly string[]): ToolReceipt;
  clearUserDrawings(): ToolReceipt;
  listUserDrawings(): PersistedUserDrawing[];
  restoreUserDrawings(drawings: readonly PersistedUserDrawing[], activeTimeframe?: Timeframe): number;
  applySnapshot(drawings: readonly PersistedUserDrawing[], activeTimeframe?: Timeframe): number;
  // Custom indicator Worker-to-Cache & Backtest overlay controls (Milestone 4)
  mountCustomIndicator(def: CustomIndicatorDef, seriesByTs: CustomIndicatorSeriesMap): ToolReceipt;
  refreshCustomIndicator(def: CustomIndicatorDef, seriesByTs: CustomIndicatorSeriesMap): boolean;
  unmountCustomIndicator(id: string): ToolReceipt;
  renderBacktestSignals(signals: readonly BacktestSignalMarker[]): ToolReceipt;
  clearBacktestSignals(): ToolReceipt;
  scrollToTimestamp(timestamp: number, animationDuration?: number): void;
}

/** Narrow slice of the klinecharts Chart API we depend on (eases mocking). */
export type ChartLike = Pick<
  Chart,
  | 'createOverlay'
  | 'overrideOverlay'
  | 'removeOverlay'
  | 'getOverlays'
  | 'createIndicator'
  | 'overrideIndicator'
  | 'removeIndicator'
  | 'getIndicators'
  | 'getDataList'
  | 'getVisibleRange'
> & {
  scrollToTimestamp?: Chart['scrollToTimestamp'];
};

const DEFAULT_LINE_COLOR = '#f5a623';
const DEFAULT_RANGE_COLOR = '#2f80ed';

function toCandle(d: KLineData): Candle {
  return { timestamp: d.timestamp, open: d.open, high: d.high, low: d.low, close: d.close, volume: d.volume ?? 0 };
}

/** Normalize unix seconds (LLM common slip) to unix milliseconds expected by KLineChart. */
export function normalizeTimestampMs(ts: number): number {
  if (!Number.isFinite(ts) || ts <= 0) return Date.now();
  return ts < 1e12 ? Math.round(ts * 1000) : Math.round(ts);
}

function estimateBarIntervalMs(data: readonly KLineData[]): number {
  if (data.length < 2) return 3_600_000;
  const diffs: number[] = [];
  const start = Math.max(1, data.length - 12);
  for (let i = start; i < data.length; i++) {
    const d = data[i]!.timestamp - data[i - 1]!.timestamp;
    if (d > 0 && Number.isFinite(d)) diffs.push(d);
  }
  if (diffs.length === 0) return 3_600_000;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)]!;
}

function extractPersistedPoints(o: Overlay): PersistedPoint[] {
  const pts: PersistedPoint[] = [];
  for (const p of o.points) {
    if (typeof p.value === 'number' && Number.isFinite(p.value)) {
      const ts = typeof p.timestamp === 'number' && Number.isFinite(p.timestamp) ? p.timestamp : 0;
      pts.push({ timestamp: ts, value: p.value });
    }
  }
  return pts;
}

function isUserOverlayComplete(o: Overlay): boolean {
  const pts = extractPersistedPoints(o);
  if (o.name === 'horizontalStraightLine' || o.name === HORIZONTAL_RAY_OVERLAY || o.name === ANCHORED_VWAP_OVERLAY) {
    return pts.length >= 1;
  }
  if (o.name === PATH_DRAWING_OVERLAY) {
    return deduplicatePathPoints(pts).length >= 2;
  }
  if (o.name === HARMONIC_XABCD_OVERLAY) return pts.length >= 5;
  if (o.name === HARMONIC_ABCD_OVERLAY) return pts.length >= 4;
  if (
    o.name === PRO_FIB_EXTENSION_OVERLAY ||
    o.name === PRO_FIB_CHANNEL_OVERLAY ||
    o.name === POSITION_PLAN_OVERLAY
  ) {
    return pts.length >= 3;
  }
  if (o.name === PRO_FRVP_OVERLAY || o.name === PRO_ZONE_BOX_OVERLAY || o.name === TEXT_CALLOUT_OVERLAY) {
    return pts.length >= 2;
  }
  return pts.length >= 2;
}

function buildOverlayStylesFromConfig(cfg: DrawingConfig) {
  const color = cfg.color ?? '#38bdf8';
  return {
    line: {
      color,
      size: 1.5,
      style: cfg.lineStyle ?? 'solid',
      dashedValue: [6, 4],
    },
    point: {
      color,
      borderColor: '#0f172a',
      activeColor: '#e2e8f0',
    },
  };
}

function cloneConfig(cfg: DrawingConfig): DrawingConfig {
  return {
    ...cfg,
    ...(Array.isArray(cfg.ratios) ? { ratios: [...cfg.ratios] } : {}),
    ...(Array.isArray(cfg.timeSequence) ? { timeSequence: [...cfg.timeSequence] } : {}),
    ...(cfg.visibility
      ? {
          visibility: {
            ...cfg.visibility,
            ...(Array.isArray(cfg.visibility.timeframes)
              ? { timeframes: [...cfg.visibility.timeframes] }
              : {}),
          },
        }
      : {}),
    ...(cfg.alert ? { alert: { ...cfg.alert } } : {}),
  };
}

function extractConfig(o: Overlay): DrawingConfig {
  const ext = (o.extendData ?? {}) as DrawingExtendData;
  const kind = o.name as UserOverlayKind;
  const fallbackSide =
    kind === POSITION_PLAN_OVERLAY
      ? ext.config?.side ?? ((o.points[1]?.value ?? 0) < (o.points[0]?.value ?? 0) ? 'short' : 'long')
      : undefined;
  const defaults = defaultDrawingConfig(kind, fallbackSide);
  const raw = ext.config ?? {};
  return cloneConfig({
    ...defaults,
    ...raw,
    visibility: raw.visibility ?? defaults.visibility,
  });
}

function toPersistedRecord(o: Overlay, now = Date.now()): PersistedUserDrawing {
  const ext = (o.extendData ?? {}) as DrawingExtendData;
  const cfg = extractConfig(o);
  return {
    id: o.id,
    name: o.name as UserOverlayKind,
    points: extractPersistedPoints(o),
    config: {
      ...cfg,
      locked: Boolean(o.lock ?? cfg.locked),
    },
    createdAt: ext.createdAt ?? now,
    updatedAt: now,
  };
}

export function createChartController(
  chart: ChartLike,
  deps: {
    setTimeframe: (tf: Timeframe) => void | Promise<void>;
    getContextMeta?: () => { market: MarketType; symbol: string; timeframe: Timeframe };
    onChange?: () => void;
    /** Legacy full-list callback (optional) */
    onUserDrawingsChange?: (drawings: PersistedUserDrawing[]) => void;
    /** Zero-loss patch callbacks (Store-as-Source-of-Truth) */
    onUserDrawingUpsert?: (drawing: PersistedUserDrawing) => void;
    onUserDrawingsBatchUpsert?: (drawings: PersistedUserDrawing[]) => void;
    onUserDrawingRemove?: (id: string) => void;
    onUserDrawingsBatchRemove?: (ids: string[]) => void;
    onUserDrawingsClearAll?: () => void;
    onSelectionChange?: (id: string | null, snapshot: SelectedOverlaySnapshot | null) => void;
    onDrawingFinished?: (finishedTool?: Exclude<DrawingToolId, 'pointer'> | null) => void;
    onRequestEditCoordinates?: (id: string) => void;
    isCloneModifierPressed?: () => boolean;
    registerCustomIndicator?: (def: CustomIndicatorDef) => string;
  },
): ChartController {
  let magnetMode: MagnetMode = 'off';
  let pendingDrawingId: string | null = null;
  let lastStartedTool: Exclude<DrawingToolId, 'pointer'> | null = null;
  let selectedOverlayId: string | null = null;
  let pendingDragClone: { sourceId: string; snapshot: PersistedUserDrawing } | null = null;

  const notify = () => deps.onChange?.();

  const priceRef = () => {
    const data = chart.getDataList();
    const last = data.at(-1);
    const vr = chart.getVisibleRange();
    const slice = data.slice(Math.max(0, vr.from), Math.max(vr.from + 1, vr.to));
    const vis = slice.length > 0 ? slice : data;
    return {
      lastClose: last?.close ?? Number.NaN,
      lastTs: last?.timestamp ?? Date.now(),
      visibleLow: vis.length ? Math.min(...vis.map((d) => d.low)) : Number.NaN,
      visibleHigh: vis.length ? Math.max(...vis.map((d) => d.high)) : Number.NaN,
    };
  };

  const firstId = (r: ReturnType<Chart['createOverlay']>): string | null =>
    Array.isArray(r) ? (r[0] ?? null) : r;

  const snapshotOverlay = (o: Overlay | undefined): SelectedOverlaySnapshot | null => {
    if (!o) return null;
    if (!USER_OVERLAY_NAMES.has(o.name) && !EDITABLE_AI_OVERLAY_NAMES.has(o.name)) return null;
    const ext = (o.extendData ?? {}) as DrawingExtendData;
    const cfg = extractConfig(o);
    return {
      id: o.id,
      name: o.name as UserOverlayKind,
      groupId: o.groupId,
      points: extractPersistedPoints(o),
      config: cfg,
      locked: Boolean(o.lock ?? cfg.locked),
      hidden: Boolean(cfg.hidden),
      label: ext.label,
    };
  };

  const getSelectedOverlay = (): SelectedOverlaySnapshot | null => {
    if (!selectedOverlayId) return null;
    const target = chart.getOverlays({ id: selectedOverlayId })[0];
    return snapshotOverlay(target);
  };

  const listUserDrawings = (): PersistedUserDrawing[] => {
    const now = Date.now();
    const userOverlays = chart.getOverlays({ groupId: USER_GROUP_ID });
    const out: PersistedUserDrawing[] = [];
    for (const o of userOverlays) {
      if (!USER_OVERLAY_NAMES.has(o.name) || !isUserOverlayComplete(o)) continue;
      out.push(toPersistedRecord(o, now));
    }
    return out;
  };

  const emitUserUpsert = (overlay: Overlay) => {
    if (!USER_OVERLAY_NAMES.has(overlay.name) || !isUserOverlayComplete(overlay)) {
      notify();
      return;
    }
    const rec = toPersistedRecord(overlay);
    if (deps.onUserDrawingUpsert) {
      deps.onUserDrawingUpsert(rec);
    } else if (deps.onUserDrawingsChange) {
      deps.onUserDrawingsChange(listUserDrawings());
    }
    notify();
  };

  const emitUserBatchUpsert = (records: PersistedUserDrawing[]) => {
    if (records.length === 0) {
      notify();
      return;
    }
    if (deps.onUserDrawingsBatchUpsert) {
      deps.onUserDrawingsBatchUpsert(records);
    } else if (deps.onUserDrawingUpsert) {
      for (const r of records) deps.onUserDrawingUpsert(r);
    } else if (deps.onUserDrawingsChange) {
      deps.onUserDrawingsChange(listUserDrawings());
    }
    notify();
  };

  const emitUserRemove = (id: string) => {
    if (deps.onUserDrawingRemove) {
      deps.onUserDrawingRemove(id);
    } else if (deps.onUserDrawingsChange) {
      deps.onUserDrawingsChange(listUserDrawings());
    }
    notify();
  };

  const emitUserBatchRemove = (ids: string[]) => {
    if (ids.length === 0) return;
    if (deps.onUserDrawingsBatchRemove) {
      deps.onUserDrawingsBatchRemove(ids);
    } else if (deps.onUserDrawingRemove) {
      for (const id of ids) deps.onUserDrawingRemove(id);
    } else if (deps.onUserDrawingsChange) {
      deps.onUserDrawingsChange(listUserDrawings());
    }
    notify();
  };

  const emitUserClearAll = () => {
    if (deps.onUserDrawingsClearAll) {
      deps.onUserDrawingsClearAll();
    } else if (deps.onUserDrawingsChange) {
      deps.onUserDrawingsChange([]);
    }
    notify();
  };

  const emitSelection = (id: string | null) => {
    selectedOverlayId = id;
    const snap = id ? snapshotOverlay(chart.getOverlays({ id })[0]) : null;
    deps.onSelectionChange?.(snap ? id : null, snap);
  };

  const setSelected = (id: string | null, forceEmit = false) => {
    if (!forceEmit && selectedOverlayId === id) return;
    emitSelection(id);
  };

  const mountPersistedOverlay = (rec: PersistedUserDrawing) => {
    const fallbackSide =
      rec.name === POSITION_PLAN_OVERLAY
        ? rec.config?.side ?? ((rec.points[1]?.value ?? 0) < (rec.points[0]?.value ?? 0) ? 'short' : 'long')
        : undefined;
    const cfg = cloneConfig({
      ...defaultDrawingConfig(rec.name, fallbackSide),
      ...(rec.config ?? {}),
    });
    return firstId(
      chart.createOverlay({
        id: rec.id,
        name: rec.name,
        groupId: USER_GROUP_ID,
        lock: Boolean(cfg.locked),
        visible: !cfg.hidden,
        mode: MAGNET_MODE_TO_KLINE[magnetMode],
        points: rec.points.map((p) => ({ timestamp: p.timestamp, value: p.value })),
        styles: buildOverlayStylesFromConfig(cfg),
        extendData: {
          createdAt: rec.createdAt,
          label: cfg.name,
          color: cfg.color,
          config: cfg,
        } satisfies DrawingExtendData,
        ...buildInteractiveCallbacks(true),
      }),
    );
  };

  const buildInteractiveCallbacks = (isUserGroup: boolean) => ({
    onDrawEnd: ({ overlay }: { overlay: Overlay }) => {
      const finishedTool = pendingDrawingId === overlay.id ? lastStartedTool : null;
      if (pendingDrawingId === overlay.id) pendingDrawingId = null;
      // PathDrawing minimum-point guard + duplicate trailing vertex cleanup (double-click!)
      if (overlay.name === PATH_DRAWING_OVERLAY) {
        const cleaned = deduplicatePathPoints(extractPersistedPoints(overlay));
        if (cleaned.length < 2) {
          chart.removeOverlay({ id: overlay.id });
          setSelected(null, true);
          notify();
          deps.onDrawingFinished?.(null);
          return;
        }
        if (cleaned.length !== overlay.points.length) {
          chart.overrideOverlay({
            id: overlay.id,
            points: cleaned.map((p) => ({ timestamp: p.timestamp, value: p.value })),
          });
        }
      }
      setSelected(overlay.id, true);
      const latest = chart.getOverlays({ id: overlay.id })[0] ?? overlay;
      if (isUserGroup) emitUserUpsert(latest);
      else notify();
      deps.onDrawingFinished?.(isUserGroup ? finishedTool : null);
    },
    onPressedMoveStart: ({ overlay }: { overlay: Overlay }) => {
      if (
        isUserGroup &&
        deps.isCloneModifierPressed?.() &&
        !overlay.lock &&
        USER_OVERLAY_NAMES.has(overlay.name) &&
        isUserOverlayComplete(overlay)
      ) {
        pendingDragClone = {
          sourceId: overlay.id,
          snapshot: toPersistedRecord(overlay),
        };
      } else {
        pendingDragClone = null;
      }
    },
    onPressedMoveEnd: ({ overlay }: { overlay: Overlay }) => {
      if (selectedOverlayId === overlay.id) {
        setSelected(overlay.id, true);
      }
      if (isUserGroup && pendingDragClone && pendingDragClone.sourceId === overlay.id) {
        const preDrag = pendingDragClone.snapshot;
        pendingDragClone = null;
        const cloneRec = clonePersistedDrawing(preDrag);
        mountPersistedOverlay(cloneRec);
        emitUserBatchUpsert([toPersistedRecord(overlay), cloneRec]);
        return;
      }
      pendingDragClone = null;
      if (isUserGroup) emitUserUpsert(overlay);
      else notify();
    },
    onDoubleClick: ({ overlay }: { overlay: Overlay }) => {
      if (
        (typeof overlay.currentStep !== 'number' || overlay.currentStep < 0) &&
        (overlay.groupId === USER_GROUP_ID ||
          (overlay.groupId === AI_GROUP_ID && EDITABLE_AI_OVERLAY_NAMES.has(overlay.name)))
      ) {
        setSelected(overlay.id, true);
        deps.onRequestEditCoordinates?.(overlay.id);
      }
    },
    onSelected: ({ overlay }: { overlay: Overlay }) => {
      if (
        overlay.groupId === USER_GROUP_ID ||
        (overlay.groupId === AI_GROUP_ID && EDITABLE_AI_OVERLAY_NAMES.has(overlay.name))
      ) {
        setSelected(overlay.id, true);
      }
    },
    onDeselected: ({ overlay }: { overlay: Overlay }) => {
      if (selectedOverlayId === overlay.id) setSelected(null, true);
    },
    onRemoved: ({ overlay }: { overlay: Overlay }) => {
      if (pendingDrawingId === overlay.id) pendingDrawingId = null;
      if (selectedOverlayId === overlay.id) setSelected(null, true);
      notify();
    },
  });

  const summarize = (o: Overlay): OverlaySummary | null => {
    const source = o.groupId === AI_GROUP_ID ? 'ai' : 'user';
    const ext = (o.extendData ?? {}) as DrawingExtendData;
    const v0 = o.points[0]?.value;
    const v1 = o.points[1]?.value;
    const v2 = o.points[2]?.value;
    if (o.name === AI_RANGE_OVERLAY || o.name === 'priceChannelLine') {
      return { id: o.id, kind: 'range', source, label: ext.label, startPrice: v0, endPrice: v1 };
    }
    if (['horizontalStraightLine', 'horizontalRayLine', 'horizontalSegment', 'priceLine', AI_LINE_OVERLAY].includes(o.name)) {
      return { id: o.id, kind: 'hline', source, label: ext.label, price: v0 };
    }
    if (o.name === PRO_FIB_RETRACEMENT_OVERLAY && typeof v0 === 'number' && typeof v1 === 'number') {
      const cfg = ext.config ?? {};
      const res = computeFibRetracement(v0, v1, {
        preset: cfg.preset ?? 'classic',
        ratios: cfg.ratios,
        logMode: cfg.logMode,
        reverse: cfg.reverse,
      });
      return {
        id: o.id,
        kind: 'fib',
        source,
        label: ext.label,
        startPrice: v0,
        endPrice: v1,
        levels: res.levels.slice(0, 7).map((l) => ({ level: l.label, price: l.price })),
      };
    }
    if (o.name === PRO_FIB_EXTENSION_OVERLAY && typeof v0 === 'number' && typeof v1 === 'number' && typeof v2 === 'number') {
      const cfg = ext.config ?? {};
      const res = computeFibExtension(v0, v1, v2, { ratios: cfg.ratios, logMode: cfg.logMode });
      return {
        id: o.id,
        kind: 'fib_ext',
        source,
        label: ext.label,
        startPrice: v0,
        endPrice: v1,
        levels: res.levels.slice(0, 7).map((l) => ({ level: l.label, price: l.price })),
      };
    }
    if (o.name === PRO_FIB_CHANNEL_OVERLAY && typeof v0 === 'number' && typeof v1 === 'number' && typeof v2 === 'number') {
      const bars = chart.getDataList();
      const i1 = resolveAnchorBarIndex(o.points[0]!, bars, { allowExtrapolateFromIndex: false });
      const i2 = resolveAnchorBarIndex(o.points[1]!, bars, { allowExtrapolateFromIndex: false });
      const i3 = resolveAnchorBarIndex(o.points[2]!, bars, { allowExtrapolateFromIndex: false });
      if (i1 !== null && i2 !== null && i3 !== null && i1 !== i2) {
        const ch = computeFibChannel(
          { index: i1, price: v0 },
          { index: i2, price: v1 },
          { index: i3, price: v2 },
          { preset: ext.config?.channelPreset, ratios: ext.config?.ratios, logMode: ext.config?.logMode },
        );
        if (ch.valid) {
          const lastIdx = Math.max(0, bars.length - 1);
          const lo = ch.priceAt(lastIdx, 0);
          const hi = ch.priceAt(lastIdx, 1);
          if (lo !== null && hi !== null) {
            return {
              id: o.id,
              kind: 'fib_channel',
              source,
              label: ext.label,
              startPrice: Math.min(lo, hi),
              endPrice: Math.max(lo, hi),
            };
          }
        }
      }
      return { id: o.id, kind: 'fib_channel', source, label: ext.label, startPrice: v0, endPrice: v2 };
    }
    if (o.name === POSITION_PLAN_OVERLAY && typeof v0 === 'number' && typeof v1 === 'number' && typeof v2 === 'number') {
      const cfg = ext.config ?? {};
      const side = cfg.side ?? (v1 < v0 ? 'short' : 'long');
      const riskAbs = side === 'long' ? v0 - v2 : v2 - v0;
      const rewardAbs = side === 'long' ? v1 - v0 : v0 - v1;
      const rrRatio = riskAbs > 0 && rewardAbs > 0 ? rewardAbs / riskAbs : null;
      return {
        id: o.id,
        kind: 'position',
        source,
        label: ext.label,
        side,
        entry: v0,
        takeProfit: v1,
        stopLoss: v2,
        rrRatio,
      };
    }
    return null;
  };

  const findIndicator = (name: IndicatorName) => chart.getIndicators({ name })[0];

  const cancelPendingDrawing = () => {
    if (!pendingDrawingId) return;
    const target = chart.getOverlays({ id: pendingDrawingId })[0];
    if (target && !isUserOverlayComplete(target)) {
      chart.removeOverlay({ id: pendingDrawingId });
    }
    pendingDrawingId = null;
    notify();
  };

  /** Commit an in-progress dynamic polyline (`pathDrawing`) via Enter key. */
  const finishPendingDrawing = (): boolean => {
    if (!pendingDrawingId) return false;
    const id = pendingDrawingId;
    const target = chart.getOverlays({ id })[0];
    if (!target || target.name !== PATH_DRAWING_OVERLAY) return false;

    pendingDrawingId = null;

    // Extract committed points ONLY: in klinecharts v10.1.1 step-drawing mode,
    // `currentStep` starts at 1 and increments on each click; a hover preview
    // point sits at index `currentStep - 1` ONLY when `points.length >= currentStep`.
    const step = target.currentStep;
    const committedPoints =
      typeof step === 'number' && step > 0 && target.points.length >= step
        ? target.points.slice(0, step - 1)
        : target.points;
    const rawPts = extractPersistedPoints({ ...target, points: committedPoints });
    const cleaned = deduplicatePathPoints(rawPts);

    const prevExt = (target.extendData ?? {}) as DrawingExtendData;
    const cfg = extractConfig(target);
    const isUser = target.groupId === USER_GROUP_ID;

    // CRITICAL (klinecharts v10.1.1): `overrideOverlay({ points })` sets
    // `currentStep = -1` WITHOUT moving the overlay out of
    // `chartStore._progressOverlayInfo`, so starting the next tool silently
    // deletes it from canvas. Remove it while `isDrawing()` is true so
    // `_progressOverlayInfo` is cleared, then re-create it as finished.
    chart.removeOverlay({ id });

    if (cleaned.length < 2) {
      setSelected(null, true);
      notify();
      deps.onDrawingFinished?.();
      return false;
    }

    chart.createOverlay({
      id,
      name: PATH_DRAWING_OVERLAY,
      groupId: isUser ? USER_GROUP_ID : AI_GROUP_ID,
      lock: Boolean(cfg.locked),
      mode: MAGNET_MODE_TO_KLINE[magnetMode],
      points: cleaned.map((p) => ({ timestamp: p.timestamp, value: p.value })),
      styles: buildOverlayStylesFromConfig(cfg),
      extendData: {
        ...prevExt,
        color: cfg.color ?? prevExt.color,
        config: cloneConfig(cfg),
      } satisfies DrawingExtendData,
      ...buildInteractiveCallbacks(isUser),
    });

    setSelected(id, true);
    const updated = chart.getOverlays({ id })[0];
    if (isUser && updated) emitUserUpsert(updated);
    else notify();
    deps.onDrawingFinished?.(isUser ? lastStartedTool : null);
    return true;
  };

  return {
    drawHorizontalLine({ price, label, color, style }) {
      const dynamicRejected = guardDynamicIndicatorLabel(label);
      if (dynamicRejected) return dynamicRejected;
      const ref = priceRef();
      const rejected = guardPrice(price, ref);
      if (rejected) return rejected;
      const meta = deps.getContextMeta?.();
      const id = firstId(
        chart.createOverlay({
          name: AI_LINE_OVERLAY,
          groupId: AI_GROUP_ID,
          lock: true,
          points: [{ timestamp: ref.lastTs, value: price }],
          extendData: {
            label,
            color: color ?? DEFAULT_LINE_COLOR,
            style: style ?? 'solid',
            ...(meta ?? {}),
          } satisfies AiOverlayExtend,
        }),
      );
      if (!id) return { ok: false, reason: 'Chart refused to create overlay (chart not ready?).' };
      notify();
      return { ok: true, overlayId: id, message: `Drew "${label}" at ${price}` };
    },

    drawPriceRange({ startPrice, endPrice, label, color }) {
      const ref = priceRef();
      const rejected = guardPrice(startPrice, ref) ?? guardPrice(endPrice, ref);
      if (rejected) return rejected;
      if (startPrice === endPrice) return { ok: false, reason: 'startPrice and endPrice must differ.' };
      const lo = Math.min(startPrice, endPrice);
      const hi = Math.max(startPrice, endPrice);
      const meta = deps.getContextMeta?.();
      const id = firstId(
        chart.createOverlay({
          name: AI_RANGE_OVERLAY,
          groupId: AI_GROUP_ID,
          lock: true,
          points: [
            { timestamp: ref.lastTs, value: hi },
            { timestamp: ref.lastTs, value: lo },
          ],
          extendData: {
            label,
            color: color ?? DEFAULT_RANGE_COLOR,
            ...(meta ?? {}),
          } satisfies AiOverlayExtend,
        }),
      );
      if (!id) return { ok: false, reason: 'Chart refused to create overlay (chart not ready?).' };
      notify();
      return { ok: true, overlayId: id, message: `Highlighted "${label}" ${lo}–${hi}` };
    },

    drawFibRetracement({
      startTimestamp,
      startPrice,
      endTimestamp,
      endPrice,
      preset = 'classic',
      logMode = false,
      reverse = false,
      extendRight = true,
      label,
    }) {
      const ref = priceRef();
      const rejected = guardPrice(startPrice, ref) ?? guardPrice(endPrice, ref);
      if (rejected) return rejected;
      if (startPrice === endPrice) {
        return { ok: false, reason: 'startPrice and endPrice must differ for Fibonacci retracement.' };
      }
      const meta = deps.getContextMeta?.();
      const cfg: DrawingConfig = {
        ...defaultDrawingConfig(PRO_FIB_RETRACEMENT_OVERLAY),
        preset,
        ratios: [...FIB_PRESETS[preset]],
        logMode,
        reverse,
        extendRight,
      };
      const id = firstId(
        chart.createOverlay({
          name: PRO_FIB_RETRACEMENT_OVERLAY,
          groupId: AI_GROUP_ID,
          lock: false,
          mode: MAGNET_MODE_TO_KLINE[magnetMode],
          points: [
            { timestamp: normalizeTimestampMs(startTimestamp), value: startPrice },
            { timestamp: normalizeTimestampMs(endTimestamp), value: endPrice },
          ],
          styles: buildOverlayStylesFromConfig(cfg),
          extendData: {
            label: label ?? 'AI Fib',
            color: cfg.color,
            config: cfg,
            ...(meta ?? {}),
          } satisfies DrawingExtendData,
          ...buildInteractiveCallbacks(false),
        }),
      );
      if (!id) return { ok: false, reason: 'Chart refused to create Fibonacci retracement overlay.' };
      notify();
      return {
        ok: true,
        overlayId: id,
        message: `已绘制斐波那契回撤 (${preset}${logMode ? ' / LOG' : ''}${reverse ? ' / 反转' : ''}) ${startPrice} → ${endPrice}`,
      };
    },

    drawFibExtension({ pointA, pointB, pointC, logMode = false, extendRight = true, label }) {
      const ref = priceRef();
      const rejected =
        guardPrice(pointA.price, ref) ??
        guardPrice(pointB.price, ref) ??
        guardPrice(pointC.price, ref);
      if (rejected) return rejected;
      if (pointA.price === pointB.price) {
        return { ok: false, reason: 'pointA.price and pointB.price must differ for Fibonacci extension.' };
      }
      const meta = deps.getContextMeta?.();
      const cfg: DrawingConfig = {
        ...defaultDrawingConfig(PRO_FIB_EXTENSION_OVERLAY),
        logMode,
        extendRight,
      };
      const id = firstId(
        chart.createOverlay({
          name: PRO_FIB_EXTENSION_OVERLAY,
          groupId: AI_GROUP_ID,
          lock: false,
          mode: MAGNET_MODE_TO_KLINE[magnetMode],
          points: [
            { timestamp: normalizeTimestampMs(pointA.timestamp), value: pointA.price },
            { timestamp: normalizeTimestampMs(pointB.timestamp), value: pointB.price },
            { timestamp: normalizeTimestampMs(pointC.timestamp), value: pointC.price },
          ],
          styles: buildOverlayStylesFromConfig(cfg),
          extendData: {
            label: label ?? 'AI Fib Ext',
            color: cfg.color,
            config: cfg,
            ...(meta ?? {}),
          } satisfies DrawingExtendData,
          ...buildInteractiveCallbacks(false),
        }),
      );
      if (!id) return { ok: false, reason: 'Chart refused to create Fibonacci extension overlay.' };
      notify();
      return {
        ok: true,
        overlayId: id,
        message: `已绘制三点斐波那契扩展 A(${pointA.price}) → B(${pointB.price}) → C(${pointC.price})`,
      };
    },

    drawFibChannel({
      pointA,
      pointB,
      pointC,
      preset = 'standard',
      logMode = false,
      extendLeft = false,
      extendRight = true,
      label,
    }) {
      const ref = priceRef();
      const rejected =
        guardPrice(pointA.price, ref) ??
        guardPrice(pointB.price, ref) ??
        guardPrice(pointC.price, ref);
      if (rejected) return rejected;
      const tA = normalizeTimestampMs(pointA.timestamp);
      const tB = normalizeTimestampMs(pointB.timestamp);
      const tC = normalizeTimestampMs(pointC.timestamp);
      if (tA === tB) {
        return { ok: false, reason: 'pointA.timestamp and pointB.timestamp must differ for Fibonacci channel.' };
      }
      const meta = deps.getContextMeta?.();
      const cfg: DrawingConfig = {
        ...defaultDrawingConfig(PRO_FIB_CHANNEL_OVERLAY),
        channelPreset: preset,
        ratios: [...FIB_CHANNEL_PRESETS[preset]],
        logMode,
        extendLeft,
        extendRight,
      };
      const id = firstId(
        chart.createOverlay({
          name: PRO_FIB_CHANNEL_OVERLAY,
          groupId: AI_GROUP_ID,
          lock: false,
          mode: MAGNET_MODE_TO_KLINE[magnetMode],
          points: [
            { timestamp: tA, value: pointA.price },
            { timestamp: tB, value: pointB.price },
            { timestamp: tC, value: pointC.price },
          ],
          styles: buildOverlayStylesFromConfig(cfg),
          extendData: {
            label: label ?? 'AI Fib 通道',
            color: cfg.color,
            config: cfg,
            ...(meta ?? {}),
          } satisfies DrawingExtendData,
          ...buildInteractiveCallbacks(false),
        }),
      );
      if (!id) return { ok: false, reason: 'Chart refused to create Fibonacci channel overlay.' };
      notify();
      return {
        ok: true,
        overlayId: id,
        message: `已绘制斐波那契通道 (${preset}${logMode ? ' / LOG' : ''}) A(${pointA.price})→B(${pointB.price}) / C(${pointC.price})`,
      };
    },

    drawPositionPlan({ side, entryTimestamp, entryPrice, stopLoss, takeProfit, endTimestamp, label }) {
      const ref = priceRef();
      const rejected = guardPositionPlan({ side, entryPrice, stopLoss, takeProfit }, ref);
      if (rejected) return rejected;
      const meta = deps.getContextMeta?.();
      const riskDefaults = loadRiskDefaults();
      const cfg: DrawingConfig = {
        ...defaultDrawingConfig(POSITION_PLAN_OVERLAY, side, riskDefaults),
        side,
      };
      const entryTsMs = normalizeTimestampMs(entryTimestamp);
      const barMs = estimateBarIntervalMs(chart.getDataList());
      const rightTsMs =
        typeof endTimestamp === 'number' && Number.isFinite(endTimestamp)
          ? normalizeTimestampMs(endTimestamp)
          : entryTsMs + barMs * 15;
      const safeRightTs = rightTsMs > entryTsMs ? rightTsMs : entryTsMs + barMs * 15;

      const riskAbs = side === 'long' ? entryPrice - stopLoss : stopLoss - entryPrice;
      const rewardAbs = side === 'long' ? takeProfit - entryPrice : entryPrice - takeProfit;
      const rrText = riskAbs > 0 && rewardAbs > 0 ? `1:${(rewardAbs / riskAbs).toFixed(2)}` : '--';

      const id = firstId(
        chart.createOverlay({
          name: POSITION_PLAN_OVERLAY,
          groupId: AI_GROUP_ID,
          lock: false,
          mode: MAGNET_MODE_TO_KLINE[magnetMode],
          points: [
            { timestamp: entryTsMs, value: entryPrice },
            { timestamp: safeRightTs, value: takeProfit },
            { timestamp: safeRightTs, value: stopLoss },
          ],
          styles: buildOverlayStylesFromConfig(cfg),
          extendData: {
            label: label ?? (side === 'long' ? 'AI 多头计划' : 'AI 空头计划'),
            color: cfg.color,
            config: cfg,
            ...(meta ?? {}),
          } satisfies DrawingExtendData,
          ...buildInteractiveCallbacks(false),
        }),
      );
      if (!id) return { ok: false, reason: 'Chart refused to create position plan overlay.' };
      notify();
      return {
        ok: true,
        overlayId: id,
        message: `已绘制${side === 'long' ? '多头' : '空头'}推演箱: Entry=${entryPrice}, SL=${stopLoss}, TP=${takeProfit}, R:R=${rrText}`,
      };
    },

    addIndicator({ name, params, pane }) {
      const existing = findIndicator(name);
      const calcParams = params && params.length > 0 ? params : undefined;
      const wantMain = pane ? pane === 'main' : MAIN_DEFAULT.has(name);
      if (existing) {
        const onMain = existing.paneId === MAIN_PANE_ID;
        if (onMain === wantMain || !pane) {
          if (calcParams) chart.overrideIndicator({ name, paneId: existing.paneId, calcParams });
          notify();
          return { ok: true, overlayId: existing.id, message: `${name} updated${calcParams ? ` (${calcParams.join(',')})` : ''}` };
        }
        chart.removeIndicator({ id: existing.id });
      }
      const id = chart.createIndicator(
        { name, ...(calcParams ? { calcParams } : {}), ...(wantMain ? { paneId: MAIN_PANE_ID } : {}) },
        wantMain,
      );
      if (!id) return { ok: false, reason: `Indicator ${name} is not supported by the chart.` };
      notify();
      return { ok: true, overlayId: id, message: `${name} added to ${wantMain ? 'main' : 'sub'} pane` };
    },

    removeIndicator(name) {
      const ok = chart.removeIndicator({ name });
      notify();
      return ok ? { ok: true } : { ok: false, reason: `${name} not present` };
    },

    hasIndicator(name) {
      return findIndicator(name) !== undefined;
    },

    async switchTimeframe({ timeframe }) {
      const market = deps.getContextMeta?.().market ?? 'crypto';
      if (!isTimeframeSupported(market, timeframe)) {
        return {
          ok: false,
          reason:
            market === 'cn_a_share' && timeframe === '4h'
              ? 'A 股每个交易日仅 4 小时，不支持 4h 周期，请改用 1h 或 1d。'
              : `Market ${market} does not support timeframe ${timeframe}.`,
        };
      }
      await deps.setTimeframe(timeframe);
      return { ok: true, message: `Timeframe switched to ${timeframe}` };
    },

    clearAiDrawings() {
      const count = chart.getOverlays({ groupId: AI_GROUP_ID }).length;
      if (selectedOverlayId) {
        const sel = chart.getOverlays({ id: selectedOverlayId })[0];
        if (sel?.groupId === AI_GROUP_ID) setSelected(null, true);
      }
      chart.removeOverlay({ groupId: AI_GROUP_ID });
      notify();
      return { ok: true, message: `Removed ${count} AI overlay(s)` };
    },

    removeAiOverlayById(id) {
      const target = chart.getOverlays({ id, groupId: AI_GROUP_ID })[0];
      if (!target) return { ok: false, reason: 'AI overlay not found.' };
      if (selectedOverlayId === id) setSelected(null, true);
      chart.removeOverlay({ id });
      notify();
      return { ok: true, message: 'Removed AI overlay.' };
    },

    listOverlays() {
      return chart
        .getOverlays()
        .map(summarize)
        .filter((o): o is OverlaySummary => o !== null);
    },

    getCandles() {
      return chart.getDataList().map(toCandle);
    },

    startUserDrawing(tool) {
      cancelPendingDrawing();
      lastStartedTool = tool;
      const overlayName = TOOL_TO_OVERLAY[tool];
      const side: PositionSide | undefined =
        tool === 'longPos' ? 'long' : tool === 'shortPos' ? 'short' : undefined;
      const riskDefaults = tool === 'longPos' || tool === 'shortPos' ? loadRiskDefaults() : undefined;
      const cfg = defaultDrawingConfig(overlayName, side, riskDefaults);
      const id = firstId(
        chart.createOverlay({
          name: overlayName,
          groupId: USER_GROUP_ID,
          mode: MAGNET_MODE_TO_KLINE[magnetMode],
          styles: buildOverlayStylesFromConfig(cfg),
          extendData: {
            createdAt: Date.now(),
            config: cfg,
          } satisfies DrawingExtendData,
          ...buildInteractiveCallbacks(true),
        }),
      );
      pendingDrawingId = id;
      return id;
    },

    cancelPendingDrawing,

    finishPendingDrawing,

    clearSelection() {
      setSelected(null, true);
    },

    setMagnetMode(mode) {
      magnetMode = mode;
      const klineMode = MAGNET_MODE_TO_KLINE[mode];
      chart.overrideOverlay({ groupId: USER_GROUP_ID, mode: klineMode });
      chart.overrideOverlay({ groupId: AI_GROUP_ID, mode: klineMode });
    },

    getSelectedOverlay,

    selectOverlayById(id) {
      const target = chart.getOverlays({ id })[0];
      if (!target) return false;
      setSelected(id, true);
      const ts = target.points[0]?.timestamp;
      if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
        chart.scrollToTimestamp?.(ts, 250);
      }
      return true;
    },

    updateOverlayConfig(id, patch) {
      const target = chart.getOverlays({ id })[0];
      if (!target) return false;
      const isUser = target.groupId === USER_GROUP_ID;
      const isEditableAi = target.groupId === AI_GROUP_ID && EDITABLE_AI_OVERLAY_NAMES.has(target.name);
      if (!isUser && !isEditableAi) return false;

      const prevExt = (target.extendData ?? {}) as DrawingExtendData;
      const prevCfg = extractConfig(target);
      const nextCfg = cloneConfig({
        ...prevCfg,
        ...patch,
        ...(patch.visibility !== undefined ? { visibility: patch.visibility } : {}),
        ...(patch.alert !== undefined ? { alert: patch.alert } : {}),
      });

      if (
        target.name === POSITION_PLAN_OVERLAY &&
        (patch.accountSize !== undefined || patch.riskPct !== undefined)
      ) {
        saveRiskDefaults({
          accountSize: nextCfg.accountSize,
          riskPct: nextCfg.riskPct,
        });
      }

      // If positionPlan side flips long <-> short, mirror TP & SL distances around Entry
      let nextPoints: Array<{ timestamp?: number; dataIndex?: number; value?: number }> | undefined;
      if (
        target.name === POSITION_PLAN_OVERLAY &&
        patch.side &&
        patch.side !== prevCfg.side &&
        target.points.length >= 3
      ) {
        const p0 = target.points[0]!;
        const p1 = target.points[1]!;
        const p2 = target.points[2]!;
        const entry = p0.value ?? 0;
        const tpDist = Math.abs((p1.value ?? entry) - entry);
        const slDist = Math.abs((p2.value ?? entry) - entry);
        const newTp = patch.side === 'long' ? entry + tpDist : Math.max(1e-8, entry - tpDist);
        const newSl = patch.side === 'long' ? Math.max(1e-8, entry - slDist) : entry + slDist;
        nextPoints = [
          { ...p0 },
          { ...p1, value: newTp },
          { ...p2, value: newSl },
        ];
        if (!patch.color) {
          nextCfg.color = patch.side === 'short' ? '#f43f5e' : '#10b981';
        }
      }

      // CRITICAL (klinecharts v10.1.1): MUST pass a brand-new extendData reference
      const nextExtendData: DrawingExtendData = {
        ...prevExt,
        color: nextCfg.color ?? prevExt.color,
        config: nextCfg,
      };

      const ok = chart.overrideOverlay({
        id,
        lock: Boolean(nextCfg.locked),
        visible: !nextCfg.hidden,
        styles: buildOverlayStylesFromConfig(nextCfg),
        extendData: nextExtendData,
        ...(nextPoints ? { points: nextPoints } : {}),
      });

      const updatedTarget = chart.getOverlays({ id })[0] ?? target;
      const activeTf = deps.getContextMeta?.().timeframe;

      // If user hid this drawing on the active timeframe (visibility rules or manual eye toggle),
      // unmount or hide cleanly while keeping it intact in storage!
      if (
        isUser &&
        activeTf &&
        patch.visibility &&
        !isDrawingVisibleOnTimeframe(nextCfg.visibility, activeTf)
      ) {
        const persisted = toPersistedRecord(updatedTarget);
        persisted.config = nextCfg;
        if (deps.onUserDrawingUpsert) deps.onUserDrawingUpsert(persisted);
        chart.removeOverlay({ id });
        if (selectedOverlayId === id) setSelected(null, true);
        notify();
        return ok;
      }

      if (selectedOverlayId === id) {
        setSelected(id, true);
      }
      if (isUser) {
        emitUserUpsert(updatedTarget);
      } else {
        notify();
      }
      return ok;
    },

    updateOverlayPoints(id, points) {
      const target = chart.getOverlays({ id })[0];
      if (!target) return { ok: false, reason: '画线对象不存在。' };
      const isUser = target.groupId === USER_GROUP_ID;
      const isEditableAi = target.groupId === AI_GROUP_ID && EDITABLE_AI_OVERLAY_NAMES.has(target.name);
      if (!isUser && !isEditableAi) {
        return { ok: false, reason: '该画线不支持修改坐标。' };
      }
      if (points.length === 0) return { ok: false, reason: '至少需要 1 个有效锚点。' };
      for (const p of points) {
        if (!Number.isFinite(p.value) || p.value <= 0) {
          return { ok: false, reason: '价格必须为大于 0 的有限数值。' };
        }
        if (!Number.isFinite(p.timestamp)) {
          return { ok: false, reason: '时间戳无效。' };
        }
      }
      const cfg = extractConfig(target);
      if (target.name === POSITION_PLAN_OVERLAY) {
        if (points.length < 3) return { ok: false, reason: '盈亏比推演箱需要 Entry / TP / SL 三个锚点。' };
        const side = cfg.side ?? 'long';
        const entry = points[0]!.value;
        const tp = points[1]!.value;
        const sl = points[2]!.value;
        if (side === 'long' && !(sl < entry && entry < tp)) {
          return { ok: false, reason: '多头计划必须满足：止损价 < 入场价 < 止盈价。' };
        }
        if (side === 'short' && !(tp < entry && entry < sl)) {
          return { ok: false, reason: '空头计划必须满足：止盈价 < 入场价 < 止损价。' };
        }
      }
      if (target.name === PRO_FIB_CHANNEL_OVERLAY && points.length >= 2) {
        if (points[0]!.timestamp === points[1]!.timestamp) {
          return { ok: false, reason: '斐波那契通道的 A 点与 B 点时间不能完全相同。' };
        }
      }

      const prevExt = (target.extendData ?? {}) as DrawingExtendData;
      const nextExtendData: DrawingExtendData = {
        ...prevExt,
        config: cloneConfig(cfg),
      };

      if (target.name === PRO_FRVP_OVERLAY || target.name === ANCHORED_VWAP_OVERLAY) {
        clearVolumeProfileCaches();
      }

      chart.overrideOverlay({
        id,
        points: points.map((p) => ({ timestamp: p.timestamp, value: p.value })),
        extendData: nextExtendData,
      });

      const updated = chart.getOverlays({ id })[0] ?? target;
      if (selectedOverlayId === id) setSelected(id, true);
      if (isUser) emitUserUpsert(updated);
      else notify();
      return { ok: true, overlayId: id, message: '坐标已更新' };
    },

    cloneOverlay(id, options) {
      const target = chart.getOverlays({ id })[0];
      if (!target || target.groupId !== USER_GROUP_ID || !USER_OVERLAY_NAMES.has(target.name)) {
        return { ok: false, reason: '仅支持克隆我的手绘线。' };
      }
      const ref = priceRef();
      const span =
        Number.isFinite(ref.visibleHigh) && Number.isFinite(ref.visibleLow) && ref.visibleHigh > ref.visibleLow
          ? ref.visibleHigh - ref.visibleLow
          : Math.abs(target.points[0]?.value ?? 100) * 0.05;
      const barMs = estimateBarIntervalMs(chart.getDataList());
      const srcRec = toPersistedRecord(target);
      const cloneRec = clonePersistedDrawing(srcRec, {
        offsetPrice: options?.offsetPrice ?? span * 0.025,
        offsetTimeMs: options?.offsetTimeMs ?? barMs * 2,
      });
      const newId = mountPersistedOverlay(cloneRec);
      if (!newId) return { ok: false, reason: '克隆画线失败。' };
      setSelected(newId, true);
      const mounted = chart.getOverlays({ id: newId })[0];
      if (mounted) emitUserUpsert(mounted);
      else notify();
      return { ok: true, overlayId: newId, message: '已克隆画线' };
    },

    setOverlayHidden(id, hidden) {
      const target = chart.getOverlays({ id })[0];
      if (!target) return false;
      if (target.groupId === AI_GROUP_ID) {
        chart.overrideOverlay({ id, visible: !hidden });
        notify();
        return true;
      }
      return Boolean(this.updateOverlayConfig(id, { hidden }));
    },

    setOverlayLocked(id, locked) {
      const target = chart.getOverlays({ id })[0];
      if (!target) return false;
      if (target.groupId === AI_GROUP_ID && !EDITABLE_AI_OVERLAY_NAMES.has(target.name)) {
        chart.overrideOverlay({ id, lock: locked });
        notify();
        return true;
      }
      return Boolean(this.updateOverlayConfig(id, { locked }));
    },

    setOverlayName(id, name) {
      const target = chart.getOverlays({ id })[0];
      if (!target) return false;
      const trimmed = name.trim();
      const prevExt = (target.extendData ?? {}) as DrawingExtendData;
      const cfg = extractConfig(target);
      const nextCfg = cloneConfig({ ...cfg, name: trimmed || undefined });
      const ok = chart.overrideOverlay({
        id,
        extendData: {
          ...prevExt,
          label: trimmed || undefined,
          config: nextCfg,
        } satisfies DrawingExtendData,
      });
      const updated = chart.getOverlays({ id })[0] ?? target;
      if (selectedOverlayId === id) setSelected(id, true);
      if (target.groupId === USER_GROUP_ID) emitUserUpsert(updated);
      else notify();
      return ok;
    },

    promoteAiOverlayToUser(id) {
      const target = chart.getOverlays({ id, groupId: AI_GROUP_ID })[0];
      if (!target || !EDITABLE_AI_OVERLAY_NAMES.has(target.name)) {
        return { ok: false, reason: 'Only editable AI overlays can be promoted to user drawings.' };
      }
      const pts = extractPersistedPoints(target);
      const prevExt = (target.extendData ?? {}) as DrawingExtendData;
      const cfg = extractConfig(target);
      const now = Date.now();
      const name = target.name as UserOverlayKind;

      chart.removeOverlay({ id });
      const newId = firstId(
        chart.createOverlay({
          name,
          groupId: USER_GROUP_ID,
          lock: Boolean(cfg.locked),
          mode: MAGNET_MODE_TO_KLINE[magnetMode],
          points: pts.map((p) => ({ timestamp: p.timestamp, value: p.value })),
          styles: buildOverlayStylesFromConfig(cfg),
          extendData: {
            createdAt: now,
            label: prevExt.label,
            color: cfg.color,
            config: cloneConfig(cfg),
          } satisfies DrawingExtendData,
          ...buildInteractiveCallbacks(true),
        }),
      );
      if (!newId) {
        return { ok: false, reason: 'Failed to promote overlay to user drawings.' };
      }
      setSelected(newId, true);
      const promoted = chart.getOverlays({ id: newId })[0];
      if (promoted) emitUserUpsert(promoted);
      else notify();
      return { ok: true, overlayId: newId, message: '已转为我的画线并持久化保存' };
    },

    deleteSelectedUserOverlay(options) {
      if (!selectedOverlayId) return { ok: false, reason: 'No drawing selected.' };
      const target = chart.getOverlays({ id: selectedOverlayId })[0];
      if (!target) {
        setSelected(null, true);
        return { ok: false, reason: 'Selected overlay not found.' };
      }
      const isUser = target.groupId === USER_GROUP_ID;
      const isEditableAi = target.groupId === AI_GROUP_ID && EDITABLE_AI_OVERLAY_NAMES.has(target.name);
      if (!isUser && !isEditableAi) {
        return { ok: false, reason: 'Selected overlay cannot be deleted here.' };
      }
      const cfg = extractConfig(target);
      if (!options?.force && Boolean(target.lock ?? cfg.locked)) {
        return { ok: false, reason: '画线已锁定，请先解锁后再删除。' };
      }
      const delId = selectedOverlayId;
      chart.removeOverlay({ id: delId });
      setSelected(null, true);
      if (isUser) emitUserRemove(delId);
      else notify();
      return { ok: true, message: isUser ? 'Removed selected user drawing.' : 'Removed selected AI drawing.' };
    },

    deleteUserOverlayById(id, options) {
      const target = chart.getOverlays({ id })[0];
      if (target) {
        const cfg = extractConfig(target);
        if (!options?.force && Boolean(target.lock ?? cfg.locked)) {
          return { ok: false, reason: '画线已锁定，请先解锁后再删除。' };
        }
        chart.removeOverlay({ id });
      }
      if (selectedOverlayId === id) setSelected(null, true);
      emitUserRemove(id);
      return { ok: true, message: 'Removed user drawing.' };
    },

    deleteUserOverlaysByIds(ids) {
      if (ids.length === 0) return { ok: false, reason: '未选择任何画线。' };
      const removable: string[] = [];
      let skippedLocked = 0;
      for (const id of ids) {
        const target = chart.getOverlays({ id })[0];
        if (target) {
          const cfg = extractConfig(target);
          if (Boolean(target.lock ?? cfg.locked)) {
            skippedLocked += 1;
            continue;
          }
          chart.removeOverlay({ id });
          if (selectedOverlayId === id) setSelected(null, true);
        }
        removable.push(id);
      }
      if (removable.length > 0) {
        emitUserBatchRemove(removable);
        return {
          ok: true,
          message:
            skippedLocked > 0
              ? `已删除 ${removable.length} 条画线（跳过 ${skippedLocked} 条锁定项）`
              : `已删除 ${removable.length} 条画线`,
        };
      }
      return { ok: false, reason: '所选画线均已锁定，请先解锁后再删除。' };
    },

    clearUserDrawings() {
      cancelPendingDrawing();
      const count = chart.getOverlays({ groupId: USER_GROUP_ID }).length;
      if (selectedOverlayId) {
        const sel = chart.getOverlays({ id: selectedOverlayId })[0];
        if (sel?.groupId === USER_GROUP_ID) setSelected(null, true);
      }
      chart.removeOverlay({ groupId: USER_GROUP_ID });
      emitUserClearAll();
      return { ok: true, message: `Removed ${count} user overlay(s)` };
    },

    listUserDrawings,

    restoreUserDrawings(drawings, activeTimeframe) {
      chart.removeOverlay({ groupId: USER_GROUP_ID });
      if (selectedOverlayId) {
        const sel = chart.getOverlays({ id: selectedOverlayId })[0];
        if (sel?.groupId === USER_GROUP_ID) setSelected(null, true);
      }
      let restored = 0;
      for (const d of drawings) {
        if (!USER_OVERLAY_NAMES.has(d.name) || d.points.length === 0) continue;
        if (activeTimeframe && !isDrawingVisibleOnTimeframe(d.config?.visibility, activeTimeframe)) {
          continue;
        }
        const id = mountPersistedOverlay(d);
        if (id) restored += 1;
      }
      notify();
      return restored;
    },

    applySnapshot(drawings, activeTimeframe) {
      const prevSel = selectedOverlayId;
      const restored = this.restoreUserDrawings(drawings, activeTimeframe);
      if (prevSel) {
        const stillThere = chart.getOverlays({ id: prevSel })[0];
        if (stillThere) setSelected(prevSel, true);
      }
      return restored;
    },

    mountCustomIndicator(def, seriesByTs) {
      const rev = setCustomIndicatorSeries(def.id, seriesByTs);
      const chartName = deps.registerCustomIndicator
        ? deps.registerCustomIndicator(def)
        : toChartIndicatorName(def.id);
      const wantMain = def.pane === 'main';
      const existing = chart.getIndicators({ name: chartName })[0];
      if (existing) {
        chart.removeIndicator({ id: existing.id });
      }
      const id = chart.createIndicator(
        {
          name: chartName,
          shortName: def.shortName || def.name.slice(0, 10),
          extendData: { rev },
          ...(wantMain ? { paneId: MAIN_PANE_ID } : {}),
        },
        wantMain,
      );
      if (!id) {
        return { ok: false, reason: `挂载自定义指标 ${def.name} 失败（图表实例未就绪）。` };
      }
      notify();
      return {
        ok: true,
        overlayId: id,
        message: `自定义指标「${def.name}」已挂载至${wantMain ? '主图' : '副图'}`,
      };
    },

    refreshCustomIndicator(def, seriesByTs) {
      const rev = setCustomIndicatorSeries(def.id, seriesByTs);
      const chartName = toChartIndicatorName(def.id);
      const existing = chart.getIndicators({ name: chartName })[0];
      if (!existing) return false;
      return chart.overrideIndicator({
        name: chartName,
        id: existing.id,
        paneId: existing.paneId,
        extendData: { rev },
      });
    },

    unmountCustomIndicator(id) {
      const chartName = toChartIndicatorName(id);
      const ok = chart.removeIndicator({ name: chartName });
      deleteCustomIndicatorSeries(id);
      notify();
      return ok ? { ok: true, message: `已移除自定义指标 ${id}` } : { ok: false, reason: `${id} 未挂载` };
    },

    renderBacktestSignals(signals) {
      chart.removeOverlay({ groupId: BACKTEST_GROUP_ID });
      let created = 0;
      for (const s of signals) {
        const id = firstId(
          chart.createOverlay({
            name: BACKTEST_SIGNAL_OVERLAY,
            groupId: BACKTEST_GROUP_ID,
            lock: true,
            points: [{ timestamp: s.timestamp, value: s.price }],
            extendData: {
              side: s.side,
              label: s.label,
              price: s.price,
            } satisfies BacktestSignalExtend,
          }),
        );
        if (id) created += 1;
      }
      notify();
      return { ok: true, message: `已在图表标注 ${created} 个回测买卖点` };
    },

    clearBacktestSignals() {
      const count = chart.getOverlays({ groupId: BACKTEST_GROUP_ID }).length;
      chart.removeOverlay({ groupId: BACKTEST_GROUP_ID });
      notify();
      return { ok: true, message: `已清除 ${count} 个回测买卖点标记` };
    },

    scrollToTimestamp(timestamp, animationDuration = 300) {
      chart.scrollToTimestamp?.(timestamp, animationDuration);
    },
  };
}
