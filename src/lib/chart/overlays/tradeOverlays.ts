import type { Overlay, OverlayFigure, OverlayPerformEventParams, OverlayTemplate } from 'klinecharts';
import {
  BACKTEST_SIGNAL_OVERLAY,
  MEASURE_BOX_OVERLAY,
  POSITION_PLAN_OVERLAY,
  USER_RECT_OVERLAY,
  type BacktestSignalExtend,
  type DrawingExtendData,
} from '../constants';
import {
  computeMeasureStats,
  computePositionPlan,
  enforcePositionPlanAnchorOrder,
  formatDurationCompact,
  type PositionSide,
} from '../fibonacciMath';
import { formatOverlayPrice, getOverlayConfig, labelStyles, withAlpha } from './shared';

function resolvePositionSide(overlay: Partial<Overlay<DrawingExtendData>> | undefined, points: Array<{ value?: number }>): PositionSide {
  const configured = overlay?.extendData?.config?.side;
  if (configured === 'long' || configured === 'short') return configured;
  const entry = points[0]?.value;
  const tp = points[1]?.value;
  if (typeof entry === 'number' && typeof tp === 'number' && tp < entry) return 'short';
  return 'long';
}

/**
 * 3-anchor Long / Short Position Plan (Risk-Reward Box).
 * - points[0] = Entry (left edge)
 * - points[1] = Take Profit (right edge)
 * - points[2] = Stop Loss (right edge, horizontally synced with points[1])
 */
export const positionPlan: OverlayTemplate<DrawingExtendData> = {
  name: POSITION_PLAN_OVERLAY,
  totalStep: 4,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: true,
  performEventMoveForDrawing: function (
    this: Overlay<DrawingExtendData>,
    { currentStep, points, performPointIndex }: OverlayPerformEventParams,
  ) {
    const side = resolvePositionSide(this, points);
    if (currentStep === 2 && points[0] && points[1] && typeof points[0].value === 'number') {
      // Preview a symmetrical 2:1 box while choosing the right edge before SL step
      const entry = points[0].value;
      const move = Math.max(Math.abs(entry) * 0.015, 1e-6);
      if (side === 'long' && typeof points[1].value === 'number' && points[1].value <= entry) {
        points[1].value = entry + move * 2;
      } else if (side === 'short' && typeof points[1].value === 'number' && points[1].value >= entry) {
        points[1].value = Math.max(1e-8, entry - move * 2);
      }
      return;
    }
    enforcePositionPlanAnchorOrder(points, side, performPointIndex);
  },
  performEventPressedMove: function (
    this: Overlay<DrawingExtendData>,
    { points, performPointIndex }: OverlayPerformEventParams,
  ) {
    const side = resolvePositionSide(this, points);
    enforcePositionPlanAnchorOrder(points, side, performPointIndex);
  },
  createPointFigures: ({ chart, coordinates, overlay, yAxis }): OverlayFigure[] => {
    if (!yAxis || coordinates.length < 2) return [];
    const cEntry = coordinates[0];
    const cTp = coordinates[1];
    const entryVal = overlay.points[0]?.value;
    if (!cEntry || !cTp || typeof entryVal !== 'number' || !Number.isFinite(entryVal)) return [];

    const side = resolvePositionSide(overlay, overlay.points);
    const cfg = getOverlayConfig(overlay);
    const cSl = coordinates[2];
    const rawTpVal = overlay.points[1]?.value;
    const rawSlVal = overlay.points[2]?.value;

    // Fallback preview while drawing step 2 (before 3rd anchor SL is placed)
    const fallbackGap = Math.max(Math.abs(entryVal) * 0.01, 1e-6);
    const tpVal =
      typeof rawTpVal === 'number' && Number.isFinite(rawTpVal)
        ? rawTpVal
        : side === 'long'
          ? entryVal + fallbackGap * 2
          : Math.max(1e-8, entryVal - fallbackGap * 2);
    const slVal =
      typeof rawSlVal === 'number' && Number.isFinite(rawSlVal)
        ? rawSlVal
        : side === 'long'
          ? Math.max(1e-8, entryVal - Math.abs(tpVal - entryVal) * 0.5)
          : entryVal + Math.abs(entryVal - tpVal) * 0.5;

    const entryY = yAxis.convertToPixel(entryVal);
    const tpY = yAxis.convertToPixel(tpVal);
    const slY = yAxis.convertToPixel(slVal);

    const xLeft = Math.min(cEntry.x, cTp.x, cSl?.x ?? cTp.x);
    const xRight = Math.max(cEntry.x, cTp.x, cSl?.x ?? cTp.x);
    const width = Math.max(32, xRight - xLeft);

    const profitTop = Math.min(entryY, tpY);
    const profitHeight = Math.max(1, Math.abs(tpY - entryY));
    const riskTop = Math.min(entryY, slY);
    const riskHeight = Math.max(1, Math.abs(slY - entryY));

    const metrics = computePositionPlan({
      side,
      entry: entryVal,
      takeProfit: tpVal,
      stopLoss: slVal,
      accountSize: cfg.accountSize,
      riskPct: cfg.riskPct,
    });

    const profitColor = '#10b981';
    const riskColor = '#f43f5e';
    const lineStyle = cfg.lineStyle ?? 'solid';

    const figures: OverlayFigure[] = [
      // Profit zone (translucent green)
      {
        type: 'rect',
        attrs: { x: xLeft, y: profitTop, width, height: profitHeight },
        styles: {
          style: 'stroke_fill',
          color: withAlpha(profitColor, 0.16),
          borderColor: withAlpha(profitColor, 0.72),
          borderSize: 1,
        },
      },
      // Risk zone (translucent red)
      {
        type: 'rect',
        attrs: { x: xLeft, y: riskTop, width, height: riskHeight },
        styles: {
          style: 'stroke_fill',
          color: withAlpha(riskColor, 0.16),
          borderColor: withAlpha(riskColor, 0.72),
          borderSize: 1,
        },
      },
      // Crisp entry midline
      {
        type: 'line',
        attrs: {
          coordinates: [
            { x: xLeft, y: entryY },
            { x: xLeft + width, y: entryY },
          ],
        },
        styles: { color: '#e2e8f0', size: 1.5, style: lineStyle, dashedValue: [6, 4] },
      },
    ];

    const sideLabel = side === 'long' ? '多头' : '空头';
    const titlePrefix = overlay.extendData?.label ? `${overlay.extendData.label} · ` : '';
    const rrText = metrics.rrRatio !== null ? `1:${metrics.rrRatio.toFixed(2)}` : '--';
    const stopPctText = metrics.riskPctMove !== null ? `-${metrics.riskPctMove.toFixed(2)}%` : '--';
    const targetPctText = metrics.rewardPctMove !== null ? `+${metrics.rewardPctMove.toFixed(2)}%` : '--';
    const qtyText =
      metrics.suggestedQty !== null
        ? ` | 仓位 ${metrics.suggestedQty >= 100 ? metrics.suggestedQty.toFixed(1) : metrics.suggestedQty.toFixed(4)}`
        : '';

    const badgeText = `${titlePrefix}${sideLabel} | R:R ${rrText} | 止损 ${stopPctText} | 目标 ${targetPctText}${qtyText}`;
    const badgeColor = side === 'long' ? '#059669' : '#e11d48';

    figures.push({
      type: 'text',
      ignoreEvent: true,
      attrs: {
        x: xLeft + 4,
        y: Math.min(profitTop, riskTop) - 4,
        text: badgeText,
        baseline: 'bottom',
      },
      styles: labelStyles(badgeColor),
    });

    // Edge price tags (TP / Entry / SL)
    figures.push(
      {
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: xLeft + width - 4,
          y: tpY + (side === 'long' ? 3 : -3),
          text: `TP ${formatOverlayPrice(chart, tpVal)}`,
          align: 'right',
          baseline: side === 'long' ? 'top' : 'bottom',
        },
        styles: {
          color: '#6ee7b7',
          size: 10,
          backgroundColor: 'rgba(13, 17, 23, 0.78)',
          paddingLeft: 3,
          paddingRight: 3,
          paddingTop: 1,
          paddingBottom: 1,
          borderRadius: 2,
        },
      },
      {
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: xLeft + width - 4,
          y: slY + (side === 'long' ? -3 : 3),
          text: `SL ${formatOverlayPrice(chart, slVal)}`,
          align: 'right',
          baseline: side === 'long' ? 'bottom' : 'top',
        },
        styles: {
          color: '#fda4af',
          size: 10,
          backgroundColor: 'rgba(13, 17, 23, 0.78)',
          paddingLeft: 3,
          paddingRight: 3,
          paddingTop: 1,
          paddingBottom: 1,
          borderRadius: 2,
        },
      },
    );

    return figures;
  },
};

/**
 * 2-point Price & Time Measure Box (TradingView Ruler style).
 */
export const measureBox: OverlayTemplate<DrawingExtendData> = {
  name: MEASURE_BOX_OVERLAY,
  totalStep: 3,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ chart, coordinates, bounding, overlay }): OverlayFigure[] => {
    if (coordinates.length < 2) return [];
    const [a, b] = coordinates;
    const p0 = overlay.points[0];
    const p1 = overlay.points[1];
    if (!a || !b || !p0 || !p1) return [];

    const stats = computeMeasureStats(p0, p1, chart.getDataList());
    const isUp = stats.priceDiff >= 0;
    const color = isUp ? '#10b981' : '#f43f5e';
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    const width = Math.max(1, Math.abs(a.x - b.x));
    const height = Math.max(1, Math.abs(a.y - b.y));
    const midX = x + width / 2;
    const midY = y + height / 2;

    const sign = stats.priceDiff >= 0 ? '+' : '';
    const diffStr = `${sign}${formatOverlayPrice(chart, stats.priceDiff)}`;
    const pctStr = stats.priceDiffPct !== null ? `${sign}${stats.priceDiffPct.toFixed(2)}%` : '--';
    const barStr = `${stats.barCount} 根K线 · ${formatDurationCompact(stats.durationMs)}`;
    const volStr =
      stats.totalVolume > 0
        ? `成交量 ${stats.totalVolume >= 1_000_000 ? `${(stats.totalVolume / 1_000_000).toFixed(2)}M` : stats.totalVolume >= 1000 ? `${(stats.totalVolume / 1000).toFixed(1)}K` : stats.totalVolume.toFixed(2)}`
        : '';

    const labelText = [diffStr + ` (${pctStr})`, barStr, volStr].filter(Boolean).join(' | ');
    const badgeY = isUp ? Math.max(18, y - 6) : Math.min(bounding.height - 6, y + height + 18);

    return [
      {
        type: 'rect',
        attrs: { x, y, width, height },
        styles: {
          style: 'stroke_fill',
          color: withAlpha(color, 0.14),
          borderColor: withAlpha(color, 0.8),
          borderSize: 1,
        },
      },
      // Crosshair axes inside box
      {
        type: 'line',
        ignoreEvent: true,
        attrs: {
          coordinates: [
            { x, y: midY },
            { x: x + width, y: midY },
          ],
        },
        styles: { color: withAlpha(color, 0.6), size: 1, style: 'dashed', dashedValue: [4, 4] },
      },
      {
        type: 'line',
        ignoreEvent: true,
        attrs: {
          coordinates: [
            { x: midX, y },
            { x: midX, y: y + height },
          ],
        },
        styles: { color: withAlpha(color, 0.6), size: 1, style: 'dashed', dashedValue: [4, 4] },
      },
      {
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: midX,
          y: badgeY,
          text: labelText,
          align: 'center',
          baseline: isUp ? 'bottom' : 'top',
        },
        styles: labelStyles(isUp ? '#059669' : '#e11d48'),
      },
    ];
  },
};

/**
 * Interactive 2-click Price Range / Rectangle overlay for user manual drawing.
 */
export const userRect: OverlayTemplate<DrawingExtendData> = {
  name: USER_RECT_OVERLAY,
  totalStep: 3,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ coordinates, overlay }): OverlayFigure[] => {
    if (coordinates.length < 2) return [];
    const [a, b] = coordinates;
    if (!a || !b) return [];
    const cfg = getOverlayConfig(overlay);
    const borderColor = cfg.color ?? '#38bdf8';
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    const width = Math.max(1, Math.abs(a.x - b.x));
    const height = Math.max(1, Math.abs(a.y - b.y));
    const v0 = overlay.points[0]?.value;
    const v1 = overlay.points[1]?.value;
    const figures: OverlayFigure[] = [
      {
        type: 'rect',
        attrs: { x, y, width, height },
        styles: {
          style: 'stroke_fill',
          color: withAlpha(borderColor, 0.14),
          borderColor,
          borderSize: 1,
          borderStyle: cfg.lineStyle ?? 'solid',
        },
      },
    ];
    if (typeof v0 === 'number' && typeof v1 === 'number' && v0 > 0) {
      const diff = v1 - v0;
      const pct = (diff / v0) * 100;
      const sign = diff >= 0 ? '+' : '';
      figures.push({
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: x + 6,
          y: y + 4,
          text: `${sign}${pct.toFixed(2)}%`,
          baseline: 'top',
        },
        styles: labelStyles(borderColor === '#94a3b8' ? '#475569' : borderColor),
      });
    }
    return figures;
  },
};

/**
 * Backtest BUY / SELL trade marker rendered strictly under groupId: 'backtest_overlay'.
 */
export const backtestSignal: OverlayTemplate<BacktestSignalExtend> = {
  name: BACKTEST_SIGNAL_OVERLAY,
  totalStep: 2,
  lock: true,
  needDefaultPointFigure: false,
  needDefaultXAxisFigure: false,
  needDefaultYAxisFigure: false,
  createPointFigures: ({ coordinates, overlay }): OverlayFigure[] => {
    const c = coordinates[0];
    if (!c) return [];
    const ext = overlay.extendData ?? { side: 'BUY', label: 'BUY' };
    const isBuy = ext.side === 'BUY';
    const color = isBuy ? '#10b981' : '#f43f5e';
    const size = 6;
    const arrowY = isBuy ? c.y + 8 : c.y - 8;
    const triangle = isBuy
      ? [
          { x: c.x, y: arrowY - size },
          { x: c.x - size, y: arrowY + size },
          { x: c.x + size, y: arrowY + size },
        ]
      : [
          { x: c.x, y: arrowY + size },
          { x: c.x - size, y: arrowY - size },
          { x: c.x + size, y: arrowY - size },
        ];

    return [
      {
        type: 'polygon',
        ignoreEvent: true,
        attrs: { coordinates: triangle },
        styles: { style: 'fill', color },
      },
      {
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: c.x,
          y: isBuy ? arrowY + size + 3 : arrowY - size - 3,
          text: ext.label,
          align: 'center',
          baseline: isBuy ? 'top' : 'bottom',
        },
        styles: {
          ...labelStyles(color),
          size: 10,
        },
      },
    ];
  },
};
