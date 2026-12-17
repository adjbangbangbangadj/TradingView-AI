import { registerOverlay, type OverlayFigure, type OverlayTemplate } from 'klinecharts';
import {
  AI_LINE_OVERLAY,
  AI_RANGE_OVERLAY,
  BACKTEST_SIGNAL_OVERLAY,
  USER_RECT_OVERLAY,
  type AiOverlayExtend,
  type BacktestSignalExtend,
} from './constants';

export * from './constants';

export function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const labelStyles = (color: string) => ({
  style: 'fill',
  color: '#ffffff',
  backgroundColor: color,
  borderColor: color,
  borderSize: 0,
  borderRadius: 2,
  size: 11,
  paddingLeft: 4,
  paddingRight: 4,
  paddingTop: 2,
  paddingBottom: 2,
});

const aiPriceLine: OverlayTemplate<AiOverlayExtend> = {
  name: AI_LINE_OVERLAY,
  totalStep: 2,
  lock: true,
  needDefaultPointFigure: false,
  needDefaultXAxisFigure: false,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ coordinates, bounding, overlay }): OverlayFigure[] => {
    const c = coordinates[0];
    if (!c) return [];
    const { label, color, style } = overlay.extendData;
    const value = overlay.points[0]?.value;
    return [
      {
        type: 'line',
        attrs: { coordinates: [{ x: 0, y: c.y }, { x: bounding.width, y: c.y }] },
        styles: { color, size: 1, style: style ?? 'solid', dashedValue: [6, 4] },
      },
      {
        type: 'text',
        ignoreEvent: true,
        attrs: { x: 6, y: c.y - 2, text: `${label}${value !== undefined ? ` ${value}` : ''}`, baseline: 'bottom' },
        styles: labelStyles(color),
      },
    ];
  },
};

const aiPriceRange: OverlayTemplate<AiOverlayExtend> = {
  name: AI_RANGE_OVERLAY,
  totalStep: 3,
  lock: true,
  needDefaultPointFigure: false,
  needDefaultXAxisFigure: false,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ coordinates, bounding, overlay }): OverlayFigure[] => {
    const [a, b] = coordinates;
    if (!a || !b) return [];
    const { label, color } = overlay.extendData;
    const top = Math.min(a.y, b.y);
    const height = Math.abs(a.y - b.y);
    return [
      {
        type: 'rect',
        ignoreEvent: true,
        attrs: { x: 0, y: top, width: bounding.width, height },
        styles: { style: 'stroke_fill', color: withAlpha(color, 0.14), borderColor: withAlpha(color, 0.6), borderSize: 1 },
      },
      {
        type: 'text',
        ignoreEvent: true,
        attrs: { x: 6, y: top + 2, text: label, baseline: 'top' },
        styles: labelStyles(color),
      },
    ];
  },
};

/**
 * Interactive 2-click Price Range / Rectangle overlay for user manual drawing
 * (klinecharts v10.1.1 has no built-in 2-point rectangle overlay).
 */
const userRect: OverlayTemplate = {
  name: USER_RECT_OVERLAY,
  totalStep: 3,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ coordinates, overlay }): OverlayFigure[] => {
    if (coordinates.length < 2) return [];
    const [a, b] = coordinates;
    if (!a || !b) return [];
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
          color: 'rgba(56, 189, 248, 0.14)',
          borderColor: '#38bdf8',
          borderSize: 1,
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
        styles: labelStyles('#0284c7'),
      });
    }
    return figures;
  },
};

/**
 * Backtest BUY / SELL trade marker rendered strictly under groupId: 'backtest_overlay'.
 */
const backtestSignal: OverlayTemplate<BacktestSignalExtend> = {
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

let registered = false;
/** Idempotent; must only be called on the client. */
export function registerAiOverlays(): void {
  if (registered) return;
  registerOverlay(aiPriceLine);
  registerOverlay(aiPriceRange);
  registerOverlay(userRect);
  registerOverlay(backtestSignal);
  registered = true;
}
