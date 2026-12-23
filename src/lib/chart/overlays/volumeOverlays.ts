import type { Coordinate, OverlayFigure, OverlayTemplate } from 'klinecharts';
import {
  ANCHORED_VWAP_OVERLAY,
  PRO_FRVP_OVERLAY,
  type DrawingExtendData,
} from '../constants';
import { projectBarIndexToX, resolveAnchorBarIndex } from '../fibonacciMath';
import {
  DEFAULT_FRVP_ROW_COUNT,
  DEFAULT_FRVP_VALUE_AREA_PCT,
  getCachedAnchoredVwap,
  getCachedVolumeProfile,
} from '../volumeProfileMath';
import { formatOverlayPrice, getOverlayConfig, labelStyles, withAlpha } from './shared';

/**
 * Fixed Range Volume Profile (`proFRVP`, 2 anchors = `totalStep: 3`).
 * - Histogram defaults to 35% of the selected range pixel width, anchored on the left edge.
 * - Splits each price row into bullish (green) / bearish (red) volume bars.
 * - Highlights POC (amber) and VAH / VAL (sky blue) with optional right extension.
 */
export const proFRVP: OverlayTemplate<DrawingExtendData> = {
  name: PRO_FRVP_OVERLAY,
  totalStep: 3,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: false,
  createPointFigures: ({ chart, coordinates, bounding, overlay, xAxis, yAxis }): OverlayFigure[] => {
    if (!xAxis || !yAxis || coordinates.length < 2) return [];
    const [c0, c1] = coordinates;
    const p0 = overlay.points[0];
    const p1 = overlay.points[1];
    if (!c0 || !c1 || !p0 || !p1) return [];

    const bars = chart.getDataList();
    if (bars.length === 0) return [];
    const i0 = resolveAnchorBarIndex(p0, bars);
    const i1 = resolveAnchorBarIndex(p1, bars);
    if (i0 === null || i1 === null) return [];

    const cfg = getOverlayConfig(overlay);
    const rowCount = cfg.rowCount ?? DEFAULT_FRVP_ROW_COUNT;
    const valueAreaPct = cfg.valueAreaPct ?? DEFAULT_FRVP_VALUE_AREA_PCT;
    const extendRight = Boolean(cfg.extendRight);
    const pocColor = cfg.color ?? '#f59e0b';
    const vaColor = '#38bdf8';

    const profile = getCachedVolumeProfile(overlay.id, bars, i0, i1, { rowCount, valueAreaPct });
    if (!profile.valid) return [];

    const xLeft = Math.min(c0.x, c1.x);
    const xRight = Math.max(c0.x, c1.x);
    const rangeWidth = Math.max(40, xRight - xLeft);
    // Default histogram occupies 35% of selected range width, anchored on left edge
    const histMaxWidth = Math.max(24, rangeWidth * 0.35);
    const lineEndX = extendRight ? bounding.width : xRight;

    const topY = yAxis.convertToPixel(profile.maxHigh);
    const bottomY = yAxis.convertToPixel(profile.minLow);
    const figures: OverlayFigure[] = [
      // Subtle bounding frame around the sampled range
      {
        type: 'rect',
        ignoreEvent: true,
        attrs: {
          x: xLeft,
          y: Math.min(topY, bottomY),
          width: rangeWidth,
          height: Math.max(2, Math.abs(bottomY - topY)),
        },
        styles: {
          style: 'stroke_fill',
          color: 'rgba(148, 163, 184, 0.04)',
          borderColor: 'rgba(148, 163, 184, 0.32)',
          borderSize: 1,
          borderStyle: 'dashed',
          borderDashedValue: [4, 4],
        },
      },
    ];

    // Horizontal buy/sell split histogram bars anchored at xLeft
    for (const bin of profile.bins) {
      if (bin.totalVol <= 0) continue;
      const yHi = yAxis.convertToPixel(bin.high);
      const yLo = yAxis.convertToPixel(bin.low);
      const rowTop = Math.min(yHi, yLo);
      const rowH = Math.max(1.5, Math.abs(yLo - yHi) - 0.8);
      const totalW = (bin.totalVol / profile.maxBinVol) * histMaxWidth;
      const buyW = (bin.buyVol / bin.totalVol) * totalW;
      const sellW = Math.max(0, totalW - buyW);
      const alpha = bin.inValueArea ? 0.45 : 0.18;

      if (buyW > 0.4) {
        figures.push({
          type: 'rect',
          ignoreEvent: true,
          attrs: { x: xLeft, y: rowTop, width: buyW, height: rowH },
          styles: { style: 'fill', color: `rgba(16, 185, 129, ${alpha})` },
        });
      }
      if (sellW > 0.4) {
        figures.push({
          type: 'rect',
          ignoreEvent: true,
          attrs: { x: xLeft + buyW, y: rowTop, width: sellW, height: rowH },
          styles: { style: 'fill', color: `rgba(244, 63, 94, ${alpha})` },
        });
      }
    }

    // Key horizontal lines: POC, VAH, VAL
    const keyLines = [
      { label: 'POC', price: profile.pocPrice, color: pocColor, size: 1.8, style: 'solid' as const },
      { label: 'VAH', price: profile.vahPrice, color: vaColor, size: 1.2, style: 'dashed' as const },
      { label: 'VAL', price: profile.valPrice, color: vaColor, size: 1.2, style: 'dashed' as const },
    ];
    for (const kl of keyLines) {
      const y = yAxis.convertToPixel(kl.price);
      if (!Number.isFinite(y)) continue;
      figures.push({
        type: 'line',
        attrs: {
          coordinates: [
            { x: xLeft, y },
            { x: lineEndX, y },
          ],
        },
        styles: {
          color: kl.color,
          size: kl.size,
          style: kl.style,
          dashedValue: [5, 4],
        },
      });
      figures.push({
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: Math.min(bounding.width - 4, lineEndX - 4),
          y: y - 2,
          text: `${kl.label} ${formatOverlayPrice(chart, kl.price)}`,
          align: 'right',
          baseline: 'bottom',
        },
        styles: {
          ...labelStyles(kl.color, '#0f172a'),
          size: 10,
        },
      });
    }

    return figures;
  },
};

/**
 * Anchored VWAP (`anchoredVwap`, 1 anchor = `totalStep: 2`).
 * Draws cumulative typical-price VWAP curve from anchor bar to latest bar
 * with optional translucent ±1σ / ±2σ standard-deviation bands.
 */
export const anchoredVwap: OverlayTemplate<DrawingExtendData> = {
  name: ANCHORED_VWAP_OVERLAY,
  totalStep: 2,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ chart, coordinates, overlay, xAxis, yAxis }): OverlayFigure[] => {
    if (!xAxis || !yAxis || coordinates.length < 1) return [];
    const p0 = overlay.points[0];
    if (!p0) return [];

    const bars = chart.getDataList();
    if (bars.length === 0) return [];
    const anchorIdx = resolveAnchorBarIndex(p0, bars);
    if (anchorIdx === null) return [];

    const cfg = getOverlayConfig(overlay);
    const accent = cfg.color ?? '#fbbf24';
    const lineStyle = cfg.lineStyle ?? 'solid';
    const showBands = cfg.showVwapBands ?? true;
    const multipliers = cfg.vwapMultipliers && cfg.vwapMultipliers.length > 0 ? cfg.vwapMultipliers : [1, 2];
    const fillOpacity = cfg.fillOpacity ?? 0.08;

    const series = getCachedAnchoredVwap(overlay.id, bars, anchorIdx, { stdevMultipliers: multipliers });
    if (series.length === 0) return [];

    const lastIdx = Math.max(0, bars.length - 1);
    const xOf = (idx: number) => projectBarIndexToX(idx, lastIdx, (i) => xAxis.convertToPixel(i));

    const vwapCoords: Coordinate[] = series.map((pt) => ({
      x: xOf(pt.index),
      y: yAxis.convertToPixel(pt.vwap),
    }));

    const figures: OverlayFigure[] = [];

    // Optional ±kσ stdev bands (outermost to innermost for clean translucent layering)
    if (showBands && series.length >= 2) {
      const sortedMults = [...multipliers].sort((a, b) => b - a);
      for (const k of sortedMults) {
        const upper: Coordinate[] = [];
        const lower: Coordinate[] = [];
        for (const pt of series) {
          const band = pt.bands[k];
          if (!band) continue;
          const x = xOf(pt.index);
          upper.push({ x, y: yAxis.convertToPixel(band.upper) });
          lower.push({ x, y: yAxis.convertToPixel(band.lower) });
        }
        if (upper.length < 2) continue;
        if (fillOpacity > 0) {
          figures.push({
            type: 'polygon',
            ignoreEvent: true,
            attrs: { coordinates: [...upper, ...lower.slice().reverse()] },
            styles: {
              style: 'fill',
              color: withAlpha(accent, k === 1 ? fillOpacity : fillOpacity * 0.55),
            },
          });
        }
        figures.push(
          {
            type: 'line',
            ignoreEvent: true,
            attrs: { coordinates: upper },
            styles: {
              color: withAlpha(accent, k === 1 ? 0.58 : 0.36),
              size: 1,
              style: 'dashed',
              dashedValue: [4, 4],
            },
          },
          {
            type: 'line',
            ignoreEvent: true,
            attrs: { coordinates: lower },
            styles: {
              color: withAlpha(accent, k === 1 ? 0.58 : 0.36),
              size: 1,
              style: 'dashed',
              dashedValue: [4, 4],
            },
          },
        );
      }
    }

    // Main AVWAP curve
    figures.push({
      type: 'line',
      attrs: { coordinates: vwapCoords },
      styles: { color: accent, size: 1.8, style: lineStyle, dashedValue: [6, 4] },
    });

    const tail = series.at(-1)!;
    const tailCoord = vwapCoords.at(-1)!;
    figures.push({
      type: 'text',
      ignoreEvent: true,
      attrs: {
        x: tailCoord.x + 4,
        y: tailCoord.y,
        text: `AVWAP ${formatOverlayPrice(chart, tail.vwap)}`,
        baseline: 'middle',
      },
      styles: labelStyles(accent, '#0f172a'),
    });

    return figures;
  },
};
