import type { Coordinate, OverlayFigure, OverlayTemplate } from 'klinecharts';
import {
  HARMONIC_ABCD_OVERLAY,
  HARMONIC_XABCD_OVERLAY,
  type DrawingExtendData,
} from '../constants';
import { analyzeHarmonicABCD, analyzeHarmonicXABCD, fmtRatio } from '../harmonicMath';
import { formatOverlayPrice, getOverlayConfig, labelStyles, withAlpha } from './shared';

function ratioTag(x: number, y: number, text: string, color: string): OverlayFigure {
  return {
    type: 'text',
    ignoreEvent: true,
    attrs: { x, y, text, align: 'center', baseline: 'middle' },
    styles: {
      color,
      size: 10,
      backgroundColor: 'rgba(13, 17, 23, 0.82)',
      paddingLeft: 3,
      paddingRight: 3,
      paddingTop: 1,
      paddingBottom: 1,
      borderRadius: 2,
    },
  };
}

function vertexTag(coord: Coordinate, letter: string, isHigh: boolean, color: string): OverlayFigure {
  return {
    type: 'text',
    ignoreEvent: true,
    attrs: {
      x: coord.x,
      y: isHigh ? coord.y - 8 : coord.y + 8,
      text: letter,
      align: 'center',
      baseline: isHigh ? 'bottom' : 'top',
    },
    styles: labelStyles(color, '#0f172a'),
  };
}

function mid(a: Coordinate, b: Coordinate): Coordinate {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * 4-point Harmonic ABCD pattern overlay (`totalStep: 5`).
 */
export const harmonicABCD: OverlayTemplate<DrawingExtendData> = {
  name: HARMONIC_ABCD_OVERLAY,
  totalStep: 5,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ chart, coordinates, overlay }): OverlayFigure[] => {
    if (coordinates.length < 2) return [];
    const cfg = getOverlayConfig(overlay);
    const fillOpacity = cfg.fillOpacity ?? 0.14;
    const lineStyle = cfg.lineStyle ?? 'solid';

    const pts = overlay.points;
    const values = pts.map((p) => p?.value);
    const hasAll4 =
      coordinates.length >= 4 &&
      coordinates[0] &&
      coordinates[1] &&
      coordinates[2] &&
      coordinates[3] &&
      typeof values[0] === 'number' &&
      typeof values[1] === 'number' &&
      typeof values[2] === 'number' &&
      typeof values[3] === 'number';

    const figures: OverlayFigure[] = [];
    const accent = cfg.color ?? '#a78bfa';

    if (!hasAll4) {
      figures.push({
        type: 'line',
        attrs: { coordinates },
        styles: { color: accent, size: 1.5, style: lineStyle, dashedValue: [5, 4] },
      });
      return figures;
    }

    const [cA, cB, cC, cD] = coordinates as [Coordinate, Coordinate, Coordinate, Coordinate];
    const analysis = analyzeHarmonicABCD([
      { value: values[0]! },
      { value: values[1]! },
      { value: values[2]! },
      { value: values[3]! },
    ]);
    const color = analysis.direction === 'bullish' ? '#10b981' : '#f43f5e';
    const letters = ['A', 'B', 'C', 'D'];

    // Translucent wing polygons ABC & BCD
    if (fillOpacity > 0) {
      figures.push(
        {
          type: 'polygon',
          ignoreEvent: true,
          attrs: { coordinates: [cA, cB, cC] },
          styles: { style: 'fill', color: withAlpha(color, fillOpacity) },
        },
        {
          type: 'polygon',
          ignoreEvent: true,
          attrs: { coordinates: [cB, cC, cD] },
          styles: { style: 'fill', color: withAlpha(color, fillOpacity) },
        },
      );
    }

    // Main pattern legs A -> B -> C -> D
    figures.push({
      type: 'line',
      attrs: { coordinates: [cA, cB, cC, cD] },
      styles: { color, size: 1.6, style: lineStyle, dashedValue: [6, 4] },
    });

    // Dashed ratio connectors A-C and B-D
    figures.push(
      {
        type: 'line',
        ignoreEvent: true,
        attrs: { coordinates: [cA, cC] },
        styles: { color: withAlpha(color, 0.7), size: 1, style: 'dashed', dashedValue: [4, 4] },
      },
      {
        type: 'line',
        ignoreEvent: true,
        attrs: { coordinates: [cB, cD] },
        styles: { color: withAlpha(color, 0.7), size: 1, style: 'dashed', dashedValue: [4, 4] },
      },
    );

    if (analysis.valid) {
      const mAC = mid(cA, cC);
      const mBD = mid(cB, cD);
      figures.push(
        ratioTag(mAC.x, mAC.y, fmtRatio(analysis.bcRetrace), color),
        ratioTag(mBD.x, mBD.y, fmtRatio(analysis.cdExt), color),
      );
    }

    // Vertex letters
    const coords = [cA, cB, cC, cD];
    for (let i = 0; i < 4; i++) {
      const isHigh = i === 0 ? values[0]! >= values[1]! : values[i]! >= values[i - 1]!;
      figures.push(vertexTag(coords[i]!, letters[i]!, isHigh, color));
    }

    // Pattern badge at D
    const dirText = analysis.direction === 'bullish' ? '看涨' : '看跌';
    const title = analysis.pattern ? `${dirText} ${analysis.pattern}` : `${dirText} ABCD (比率 ${fmtRatio(analysis.cdAbRatio)})`;
    figures.push({
      type: 'text',
      ignoreEvent: true,
      attrs: {
        x: cD.x,
        y: analysis.direction === 'bullish' ? cD.y + 24 : cD.y - 24,
        text: `${title} · PRZ ${formatOverlayPrice(chart, analysis.przPrice)}`,
        align: 'center',
        baseline: analysis.direction === 'bullish' ? 'top' : 'bottom',
      },
      styles: labelStyles(analysis.direction === 'bullish' ? '#059669' : '#e11d48'),
    });

    return figures;
  },
};

/**
 * 5-point Harmonic XABCD pattern overlay (`totalStep: 6`).
 * Automatically calculates ratios & labels Gartley / Bat / Butterfly / Crab / Deep Crab / Cypher / Shark.
 */
export const harmonicXABCD: OverlayTemplate<DrawingExtendData> = {
  name: HARMONIC_XABCD_OVERLAY,
  totalStep: 6,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ chart, coordinates, overlay }): OverlayFigure[] => {
    if (coordinates.length < 2) return [];
    const cfg = getOverlayConfig(overlay);
    const fillOpacity = cfg.fillOpacity ?? 0.14;
    const lineStyle = cfg.lineStyle ?? 'solid';

    const pts = overlay.points;
    const values = pts.map((p) => p?.value);
    const hasAll5 =
      coordinates.length >= 5 &&
      coordinates[0] &&
      coordinates[1] &&
      coordinates[2] &&
      coordinates[3] &&
      coordinates[4] &&
      typeof values[0] === 'number' &&
      typeof values[1] === 'number' &&
      typeof values[2] === 'number' &&
      typeof values[3] === 'number' &&
      typeof values[4] === 'number';

    const figures: OverlayFigure[] = [];
    const accent = cfg.color ?? '#a78bfa';

    if (!hasAll5) {
      figures.push({
        type: 'line',
        attrs: { coordinates },
        styles: { color: accent, size: 1.5, style: lineStyle, dashedValue: [5, 4] },
      });
      // Preview wing XAB while drawing points C/D
      if (coordinates.length >= 3 && fillOpacity > 0) {
        figures.push({
          type: 'polygon',
          ignoreEvent: true,
          attrs: { coordinates: [coordinates[0]!, coordinates[1]!, coordinates[2]!] },
          styles: { style: 'fill', color: withAlpha(accent, fillOpacity) },
        });
      }
      return figures;
    }

    const [cX, cA, cB, cC, cD] = coordinates as [Coordinate, Coordinate, Coordinate, Coordinate, Coordinate];
    const analysis = analyzeHarmonicXABCD([
      { value: values[0]! },
      { value: values[1]! },
      { value: values[2]! },
      { value: values[3]! },
      { value: values[4]! },
    ]);
    const color = analysis.direction === 'bullish' ? '#10b981' : '#f43f5e';
    const letters = ['X', 'A', 'B', 'C', 'D'];

    // Translucent wing polygons XAB & BCD
    if (fillOpacity > 0) {
      figures.push(
        {
          type: 'polygon',
          ignoreEvent: true,
          attrs: { coordinates: [cX, cA, cB] },
          styles: { style: 'fill', color: withAlpha(color, fillOpacity) },
        },
        {
          type: 'polygon',
          ignoreEvent: true,
          attrs: { coordinates: [cB, cC, cD] },
          styles: { style: 'fill', color: withAlpha(color, fillOpacity) },
        },
      );
    }

    // Main legs X -> A -> B -> C -> D
    figures.push({
      type: 'line',
      attrs: { coordinates: [cX, cA, cB, cC, cD] },
      styles: { color, size: 1.6, style: lineStyle, dashedValue: [6, 4] },
    });

    // Dashed ratio connectors: X-B, A-C, B-D, X-D
    figures.push(
      {
        type: 'line',
        ignoreEvent: true,
        attrs: { coordinates: [cX, cB] },
        styles: { color: withAlpha(color, 0.72), size: 1, style: 'dashed', dashedValue: [4, 4] },
      },
      {
        type: 'line',
        ignoreEvent: true,
        attrs: { coordinates: [cA, cC] },
        styles: { color: withAlpha(color, 0.72), size: 1, style: 'dashed', dashedValue: [4, 4] },
      },
      {
        type: 'line',
        ignoreEvent: true,
        attrs: { coordinates: [cB, cD] },
        styles: { color: withAlpha(color, 0.72), size: 1, style: 'dashed', dashedValue: [4, 4] },
      },
      {
        type: 'line',
        ignoreEvent: true,
        attrs: { coordinates: [cX, cD] },
        styles: { color: withAlpha(color, 0.8), size: 1, style: 'dashed', dashedValue: [5, 3] },
      },
    );

    if (analysis.valid) {
      const mXB = mid(cX, cB);
      const mAC = mid(cA, cC);
      const mBD = mid(cB, cD);
      const mXD = mid(cX, cD);
      figures.push(
        ratioTag(mXB.x, mXB.y, fmtRatio(analysis.bXa), color),
        ratioTag(mAC.x, mAC.y, fmtRatio(analysis.cAb), color),
        ratioTag(mBD.x, mBD.y, fmtRatio(analysis.dBc), color),
        ratioTag(mXD.x, mXD.y, fmtRatio(analysis.dXa), '#f8fafc'),
      );
    }

    // Vertex labels
    const coords = [cX, cA, cB, cC, cD];
    for (let i = 0; i < 5; i++) {
      const isHigh = i === 0 ? values[0]! >= values[1]! : values[i]! >= values[i - 1]!;
      figures.push(vertexTag(coords[i]!, letters[i]!, isHigh, color));
    }

    // Pattern badge at D
    const dirText = analysis.direction === 'bullish' ? '看涨' : '看跌';
    const title = analysis.pattern ? `${dirText} ${analysis.pattern}` : `${dirText} XABCD`;
    figures.push({
      type: 'text',
      ignoreEvent: true,
      attrs: {
        x: cD.x,
        y: analysis.direction === 'bullish' ? cD.y + 24 : cD.y - 24,
        text: `${title} · PRZ ${formatOverlayPrice(chart, analysis.przPrice)}`,
        align: 'center',
        baseline: analysis.direction === 'bullish' ? 'top' : 'bottom',
      },
      styles: labelStyles(analysis.direction === 'bullish' ? '#059669' : '#e11d48'),
    });

    return figures;
  },
};
