import type { Coordinate, OverlayFigure, OverlayTemplate } from 'klinecharts';
import {
  HORIZONTAL_RAY_OVERLAY,
  PATH_DRAWING_OVERLAY,
  PRO_ZONE_BOX_OVERLAY,
  TEXT_CALLOUT_OVERLAY,
  type DrawingExtendData,
} from '../constants';
import { deduplicatePathPoints } from '../volumeProfileMath';
import { formatOverlayPrice, getOverlayConfig, labelStyles, withAlpha } from './shared';

/**
 * Enhanced Supply / Demand Zone Box (`proZoneBox`, 2 anchors = `totalStep: 3`).
 * - 50% equilibrium midline (dashed), right extension toggle, custom label, demand/supply presets.
 */
export const proZoneBox: OverlayTemplate<DrawingExtendData> = {
  name: PRO_ZONE_BOX_OVERLAY,
  totalStep: 3,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ coordinates, bounding, overlay }): OverlayFigure[] => {
    if (coordinates.length < 2) return [];
    const [a, b] = coordinates;
    if (!a || !b) return [];

    const cfg = getOverlayConfig(overlay);
    const isSupply = cfg.zoneSide === 'supply';
    const baseColor = cfg.color ?? (isSupply ? '#f43f5e' : '#10b981');
    const extendRight = cfg.extendRight ?? true;
    const showMidline = cfg.showMidline ?? true;
    const fillOpacity = cfg.fillOpacity ?? 0.16;
    const text = (cfg.text ?? overlay.extendData?.label ?? '').trim();

    const x = Math.min(a.x, b.x);
    const xEnd = extendRight ? bounding.width : Math.max(a.x, b.x);
    const width = Math.max(8, xEnd - x);
    const y = Math.min(a.y, b.y);
    const height = Math.max(2, Math.abs(a.y - b.y));
    const midY = y + height / 2;

    const figures: OverlayFigure[] = [
      {
        type: 'rect',
        attrs: { x, y, width, height },
        styles: {
          style: 'stroke_fill',
          color: withAlpha(baseColor, fillOpacity),
          borderColor: withAlpha(baseColor, 0.85),
          borderSize: 1.2,
          borderStyle: cfg.lineStyle ?? 'solid',
        },
      },
    ];

    if (showMidline) {
      figures.push({
        type: 'line',
        ignoreEvent: true,
        attrs: {
          coordinates: [
            { x, y: midY },
            { x: x + width, y: midY },
          ],
        },
        styles: {
          color: withAlpha(baseColor, 0.78),
          size: 1,
          style: 'dashed',
          dashedValue: [5, 4],
        },
      });
    }

    if (text) {
      figures.push({
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: x + 6,
          y: height >= 24 ? y + 5 : y - 4,
          text,
          baseline: height >= 24 ? 'top' : 'bottom',
        },
        styles: labelStyles(baseColor, '#ffffff'),
      });
    }

    return figures;
  },
};

/**
 * Horizontal Ray (`horizontalRay`, 1 anchor = `totalStep: 2`).
 * Extends strictly rightward from anchor to keep historical left candles clean.
 */
export const horizontalRay: OverlayTemplate<DrawingExtendData> = {
  name: HORIZONTAL_RAY_OVERLAY,
  totalStep: 2,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: false,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ chart, coordinates, bounding, overlay }): OverlayFigure[] => {
    const c = coordinates[0];
    const price = overlay.points[0]?.value;
    if (!c || typeof price !== 'number') return [];

    const cfg = getOverlayConfig(overlay);
    const color = cfg.color ?? '#38bdf8';
    const note = (cfg.text ?? overlay.extendData?.label ?? '').trim();
    const priceText = formatOverlayPrice(chart, price);
    const badge = note ? `${note} · ${priceText}` : priceText;

    return [
      {
        type: 'line',
        attrs: {
          coordinates: [
            { x: c.x, y: c.y },
            { x: bounding.width, y: c.y },
          ],
        },
        styles: {
          color,
          size: 1.5,
          style: cfg.lineStyle ?? 'solid',
          dashedValue: [6, 4],
        },
      },
      {
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: Math.min(bounding.width - 6, c.x + 6),
          y: c.y - 3,
          text: badge,
          baseline: 'bottom',
        },
        styles: labelStyles(color, '#0f172a'),
      },
    ];
  },
};

/**
 * Dynamic multi-segment Path Drawing with trailing arrow (`pathDrawing`).
 * - `totalStep: 20` allows up to 19 segments; completes natively on double-click
 *   (`mouseDoubleClickEvent -> overlay.forceComplete()`) or via `Enter` key.
 */
export const pathDrawing: OverlayTemplate<DrawingExtendData> = {
  name: PATH_DRAWING_OVERLAY,
  totalStep: 20,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: false,
  needDefaultYAxisFigure: false,
  createPointFigures: ({ coordinates, overlay }): OverlayFigure[] => {
    if (coordinates.length < 2) return [];
    const cfg = getOverlayConfig(overlay);
    const color = cfg.color ?? '#38bdf8';

    // Deduplicate consecutive near-identical coordinates (e.g. from double-click)
    const clean: Coordinate[] = [];
    for (const c of coordinates) {
      const prev = clean.at(-1);
      if (prev && Math.hypot(c.x - prev.x, c.y - prev.y) < 1.5) continue;
      clean.push(c);
    }
    if (clean.length < 2) return [];

    const figures: OverlayFigure[] = [
      {
        type: 'line',
        attrs: { coordinates: clean },
        styles: {
          color,
          size: 1.8,
          style: cfg.lineStyle ?? 'solid',
          dashedValue: [6, 4],
        },
      },
    ];

    // Direction arrowhead at the end of the final segment
    const pPrev = clean[clean.length - 2]!;
    const pEnd = clean[clean.length - 1]!;
    const angle = Math.atan2(pEnd.y - pPrev.y, pEnd.x - pPrev.x);
    const headLen = 10;
    const spread = 0.48;
    const left: Coordinate = {
      x: pEnd.x - headLen * Math.cos(angle - spread),
      y: pEnd.y - headLen * Math.sin(angle - spread),
    };
    const right: Coordinate = {
      x: pEnd.x - headLen * Math.cos(angle + spread),
      y: pEnd.y - headLen * Math.sin(angle + spread),
    };

    figures.push({
      type: 'polygon',
      ignoreEvent: true,
      attrs: { coordinates: [pEnd, left, right] },
      styles: { style: 'fill', color },
    });

    // Subtle hint badge while actively drawing
    const rawDedup = deduplicatePathPoints(overlay.points);
    if (overlay.currentStep > 0 && rawDedup.length >= 2) {
      figures.push({
        type: 'text',
        ignoreEvent: true,
        attrs: { x: pEnd.x + 8, y: pEnd.y - 8, text: '双击/Enter 完成 · Esc 取消', baseline: 'bottom' },
        styles: {
          color: '#e2e8f0',
          size: 10,
          backgroundColor: 'rgba(15, 23, 42, 0.85)',
          paddingLeft: 4,
          paddingRight: 4,
          paddingTop: 2,
          paddingBottom: 2,
          borderRadius: 2,
        },
      });
    }

    return figures;
  },
};

/**
 * Text Callout with pointer leader line (`textCallout`, 2 anchors = `totalStep: 3`).
 * - points[0] = target arrow tip on candle/price
 * - points[1] = text card anchor position
 */
export const textCallout: OverlayTemplate<DrawingExtendData> = {
  name: TEXT_CALLOUT_OVERLAY,
  totalStep: 3,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: false,
  needDefaultYAxisFigure: false,
  createPointFigures: ({ coordinates, overlay }): OverlayFigure[] => {
    if (coordinates.length < 2) return [];
    const [tip, box] = coordinates;
    if (!tip || !box) return [];

    const cfg = getOverlayConfig(overlay);
    const color = cfg.color ?? '#f59e0b';
    const text = (cfg.text ?? overlay.extendData?.label ?? '复盘标注').trim() || '复盘标注';

    const angle = Math.atan2(tip.y - box.y, tip.x - box.x);
    const headLen = 8;
    const spread = 0.5;
    const arrowPts: Coordinate[] = [
      tip,
      { x: tip.x - headLen * Math.cos(angle - spread), y: tip.y - headLen * Math.sin(angle - spread) },
      { x: tip.x - headLen * Math.cos(angle + spread), y: tip.y - headLen * Math.sin(angle + spread) },
    ];

    return [
      {
        type: 'line',
        attrs: { coordinates: [tip, box] },
        styles: {
          color,
          size: 1.4,
          style: cfg.lineStyle ?? 'solid',
          dashedValue: [4, 4],
        },
      },
      {
        type: 'polygon',
        ignoreEvent: true,
        attrs: { coordinates: arrowPts },
        styles: { style: 'fill', color },
      },
      {
        type: 'text',
        attrs: {
          x: box.x,
          y: box.y,
          text,
          align: box.x >= tip.x ? 'left' : 'right',
          baseline: 'middle',
        },
        styles: {
          style: 'stroke_fill',
          color: '#f8fafc',
          backgroundColor: 'rgba(18, 24, 38, 0.92)',
          borderColor: color,
          borderSize: 1.2,
          borderRadius: 4,
          size: 11,
          paddingLeft: 7,
          paddingRight: 7,
          paddingTop: 4,
          paddingBottom: 4,
        },
      },
    ];
  },
};
