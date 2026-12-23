import type { OverlayFigure, OverlayTemplate } from 'klinecharts';
import { AI_LINE_OVERLAY, AI_RANGE_OVERLAY, type AiOverlayExtend } from '../constants';
import { labelStyles, withAlpha } from './shared';

export const aiPriceLine: OverlayTemplate<AiOverlayExtend> = {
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

export const aiPriceRange: OverlayTemplate<AiOverlayExtend> = {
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
