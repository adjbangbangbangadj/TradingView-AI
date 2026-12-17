import type { Chart, KLineData, Overlay } from 'klinecharts';
import { AI_GROUP_ID, AI_LINE_OVERLAY, AI_RANGE_OVERLAY, type AiOverlayExtend } from './constants';
import { guardDynamicIndicatorLabel, guardPrice, type ToolReceipt } from './priceGuard';
import { isTimeframeSupported } from '../market/catalog';
import type { OverlaySummary } from '../ai/contextSerializer';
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
}

/** Narrow slice of the klinecharts Chart API we depend on (eases mocking). */
export type ChartLike = Pick<
  Chart,
  | 'createOverlay'
  | 'removeOverlay'
  | 'getOverlays'
  | 'createIndicator'
  | 'overrideIndicator'
  | 'removeIndicator'
  | 'getIndicators'
  | 'getDataList'
  | 'getVisibleRange'
>;

const DEFAULT_LINE_COLOR = '#f5a623';
const DEFAULT_RANGE_COLOR = '#2f80ed';

function toCandle(d: KLineData): Candle {
  return { timestamp: d.timestamp, open: d.open, high: d.high, low: d.low, close: d.close, volume: d.volume ?? 0 };
}

export function createChartController(
  chart: ChartLike,
  deps: {
    setTimeframe: (tf: Timeframe) => void | Promise<void>;
    getContextMeta?: () => { market: MarketType; symbol: string; timeframe: Timeframe };
    onChange?: () => void;
  },
): ChartController {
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
  };
}
