import type { Chart, KLineData, Overlay, OverlayMode } from 'klinecharts';
import {
  AI_GROUP_ID,
  AI_LINE_OVERLAY,
  AI_RANGE_OVERLAY,
  BACKTEST_GROUP_ID,
  BACKTEST_SIGNAL_OVERLAY,
  TOOL_TO_OVERLAY,
  USER_GROUP_ID,
  USER_OVERLAY_NAMES,
  type AiOverlayExtend,
  type BacktestSignalExtend,
  type DrawingToolId,
  type UserOverlayKind,
} from './constants';
import {
  deleteCustomIndicatorSeries,
  setCustomIndicatorSeries,
  toChartIndicatorName,
} from './customIndicatorCache';
import { guardDynamicIndicatorLabel, guardPrice, type ToolReceipt } from './priceGuard';
import type { PersistedPoint, PersistedUserDrawing } from './userDrawings';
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

export interface ChartController {
  drawHorizontalLine(a: DrawHLineArgs): ToolReceipt;
  drawPriceRange(a: DrawRangeArgs): ToolReceipt;
  addIndicator(a: AddIndicatorArgs): ToolReceipt;
  removeIndicator(name: IndicatorName): ToolReceipt;
  hasIndicator(name: IndicatorName): boolean;
  switchTimeframe(a: { timeframe: Timeframe }): Promise<ToolReceipt>;
  clearAiDrawings(): ToolReceipt;
  listOverlays(): OverlaySummary[];
  getCandles(): Candle[];
  // Manual user drawing controls (strictly groupId: 'user_overlay')
  startUserDrawing(tool: Exclude<DrawingToolId, 'pointer'>): string | null;
  cancelPendingDrawing(): void;
  setMagnetMode(enabled: boolean): void;
  deleteSelectedUserOverlay(): ToolReceipt;
  clearUserDrawings(): ToolReceipt;
  listUserDrawings(): PersistedUserDrawing[];
  restoreUserDrawings(drawings: readonly PersistedUserDrawing[]): number;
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
  if (o.name === 'horizontalStraightLine') return pts.length >= 1;
  return pts.length >= 2;
}

export function createChartController(
  chart: ChartLike,
  deps: {
    setTimeframe: (tf: Timeframe) => void | Promise<void>;
    getContextMeta?: () => { market: MarketType; symbol: string; timeframe: Timeframe };
    onChange?: () => void;
    onUserDrawingsChange?: (drawings: PersistedUserDrawing[]) => void;
    onSelectionChange?: (id: string | null) => void;
    onDrawingFinished?: () => void;
    registerCustomIndicator?: (def: CustomIndicatorDef) => string;
  },
): ChartController {
  let magnetMode: OverlayMode = 'normal';
  let pendingDrawingId: string | null = null;
  let selectedUserOverlayId: string | null = null;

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

  const listUserDrawings = (): PersistedUserDrawing[] => {
    const now = Date.now();
    const userOverlays = chart.getOverlays({ groupId: USER_GROUP_ID });
    const out: PersistedUserDrawing[] = [];
    for (const o of userOverlays) {
      if (!USER_OVERLAY_NAMES.has(o.name) || !isUserOverlayComplete(o)) continue;
      const ext = (o.extendData ?? {}) as { createdAt?: number };
      out.push({
        id: o.id,
        name: o.name as UserOverlayKind,
        points: extractPersistedPoints(o),
        createdAt: ext.createdAt ?? now,
        updatedAt: now,
      });
    }
    return out;
  };

  const emitUserDrawings = () => {
    deps.onUserDrawingsChange?.(listUserDrawings());
    notify();
  };

  const setSelected = (id: string | null) => {
    if (selectedUserOverlayId === id) return;
    selectedUserOverlayId = id;
    deps.onSelectionChange?.(id);
  };

  const buildUserCallbacks = () => ({
    onDrawEnd: ({ overlay }: { overlay: Overlay }) => {
      if (pendingDrawingId === overlay.id) pendingDrawingId = null;
      setSelected(overlay.id);
      emitUserDrawings();
      deps.onDrawingFinished?.();
    },
    onPressedMoveEnd: () => {
      emitUserDrawings();
    },
    onSelected: ({ overlay }: { overlay: Overlay }) => {
      if (overlay.groupId === USER_GROUP_ID) setSelected(overlay.id);
    },
    onDeselected: ({ overlay }: { overlay: Overlay }) => {
      if (selectedUserOverlayId === overlay.id) setSelected(null);
    },
    onRemoved: ({ overlay }: { overlay: Overlay }) => {
      if (pendingDrawingId === overlay.id) pendingDrawingId = null;
      if (selectedUserOverlayId === overlay.id) setSelected(null);
      notify();
    },
  });

  const summarize = (o: Overlay): OverlaySummary | null => {
    const source = o.groupId === AI_GROUP_ID ? 'ai' : 'user';
    const ext = (o.extendData ?? {}) as Partial<AiOverlayExtend>;
    const v0 = o.points[0]?.value;
    const v1 = o.points[1]?.value;
    if (o.name === AI_RANGE_OVERLAY || o.name === 'priceChannelLine') {
      return { id: o.id, kind: 'range', source, label: ext.label, startPrice: v0, endPrice: v1 };
    }
    if (['horizontalStraightLine', 'horizontalRayLine', 'horizontalSegment', 'priceLine', AI_LINE_OVERLAY].includes(o.name)) {
      return { id: o.id, kind: 'hline', source, label: ext.label, price: v0 };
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
      chart.removeOverlay({ groupId: AI_GROUP_ID });
      notify();
      return { ok: true, message: `Removed ${count} AI overlay(s)` };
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
      const overlayName = TOOL_TO_OVERLAY[tool];
      const id = firstId(
        chart.createOverlay({
          name: overlayName,
          groupId: USER_GROUP_ID,
          mode: magnetMode,
          styles: {
            line: { color: '#38bdf8', size: 1.5 },
            point: { color: '#38bdf8', borderColor: '#0f172a', activeColor: '#7dd3fc' },
          },
          extendData: { createdAt: Date.now() },
          ...buildUserCallbacks(),
        }),
      );
      pendingDrawingId = id;
      return id;
    },

    cancelPendingDrawing,

    setMagnetMode(enabled) {
      magnetMode = enabled ? 'weak_magnet' : 'normal';
      chart.overrideOverlay({ groupId: USER_GROUP_ID, mode: magnetMode });
    },

    deleteSelectedUserOverlay() {
      if (!selectedUserOverlayId) return { ok: false, reason: 'No user drawing selected.' };
      const target = chart.getOverlays({ id: selectedUserOverlayId, groupId: USER_GROUP_ID })[0];
      if (!target) {
        setSelected(null);
        return { ok: false, reason: 'Selected overlay is not a user drawing.' };
      }
      chart.removeOverlay({ id: selectedUserOverlayId });
      setSelected(null);
      emitUserDrawings();
      return { ok: true, message: 'Removed selected user drawing.' };
    },

    clearUserDrawings() {
      cancelPendingDrawing();
      const count = chart.getOverlays({ groupId: USER_GROUP_ID }).length;
      chart.removeOverlay({ groupId: USER_GROUP_ID });
      setSelected(null);
      emitUserDrawings();
      return { ok: true, message: `Removed ${count} user overlay(s)` };
    },

    listUserDrawings,

    restoreUserDrawings(drawings) {
      chart.removeOverlay({ groupId: USER_GROUP_ID });
      setSelected(null);
      let restored = 0;
      for (const d of drawings) {
        if (!USER_OVERLAY_NAMES.has(d.name) || d.points.length === 0) continue;
        const id = firstId(
          chart.createOverlay({
            id: d.id,
            name: d.name,
            groupId: USER_GROUP_ID,
            mode: magnetMode,
            points: d.points.map((p) => ({ timestamp: p.timestamp, value: p.value })),
            styles: {
              line: { color: '#38bdf8', size: 1.5 },
              point: { color: '#38bdf8', borderColor: '#0f172a', activeColor: '#7dd3fc' },
            },
            extendData: { createdAt: d.createdAt },
            ...buildUserCallbacks(),
          }),
        );
        if (id) restored += 1;
      }
      notify();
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
