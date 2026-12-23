import type { OverlayFigure, OverlayTemplate } from 'klinecharts';
import {
  PRO_FIB_CHANNEL_OVERLAY,
  PRO_FIB_EXTENSION_OVERLAY,
  PRO_FIB_RETRACEMENT_OVERLAY,
  PRO_FIB_TIME_ZONE_OVERLAY,
  type DrawingExtendData,
} from '../constants';
import {
  computeFibChannel,
  computeFibExtension,
  computeFibRetracement,
  computeFibTimeZones,
  projectBarIndexToX,
  resolveAnchorBarIndex,
} from '../fibonacciMath';
import {
  formatOverlayPrice,
  getOverlayConfig,
  isGoldenZonePair,
  labelStyles,
  levelColorForRatio,
  withAlpha,
} from './shared';

/**
 * Enhanced 2-point Fibonacci Retracement (Linear & Log data-space projection).
 * CRITICAL: Always computes level prices via `fibonacciMath.ts` and projects via `yAxis.convertToPixel`.
 */
export const proFibRetracement: OverlayTemplate<DrawingExtendData> = {
  name: PRO_FIB_RETRACEMENT_OVERLAY,
  totalStep: 3,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ chart, coordinates, bounding, overlay, yAxis }): OverlayFigure[] => {
    if (!yAxis || coordinates.length < 2) return [];
    const [c0, c1] = coordinates;
    const p0Val = overlay.points[0]?.value;
    const p1Val = overlay.points[1]?.value;
    if (!c0 || !c1 || typeof p0Val !== 'number' || typeof p1Val !== 'number') return [];

    const cfg = getOverlayConfig(overlay);
    const accent = cfg.color ?? overlay.extendData?.color ?? '#f59e0b';
    const lineStyle = cfg.lineStyle ?? 'solid';
    const extendRight = cfg.extendRight ?? true;
    const fillOpacity = cfg.fillOpacity ?? 0.08;

    const { levels, usedLogMode } = computeFibRetracement(p0Val, p1Val, {
      preset: cfg.preset ?? 'classic',
      ratios: cfg.ratios,
      logMode: cfg.logMode,
      reverse: cfg.reverse,
    });
    if (levels.length === 0) return [];

    const xStart = Math.max(0, Math.min(c0.x, c1.x));
    const xEnd = extendRight ? bounding.width : Math.max(c0.x, c1.x);
    const width = Math.max(12, xEnd - xStart);

    const projected = levels
      .map((lvl) => ({ ...lvl, y: yAxis.convertToPixel(lvl.price) }))
      .filter((lvl) => Number.isFinite(lvl.y));

    const figures: OverlayFigure[] = [];

    // Translucent bands between adjacent levels (sorted by price/ratio)
    if (fillOpacity > 0 && projected.length >= 2) {
      const sorted = [...projected].sort((a, b) => a.ratio - b.ratio);
      for (let i = 0; i < sorted.length - 1; i++) {
        const cur = sorted[i]!;
        const nxt = sorted[i + 1]!;
        const bandTop = Math.min(cur.y, nxt.y);
        const bandH = Math.abs(nxt.y - cur.y);
        if (bandH < 0.5 || bandTop > bounding.height || bandTop + bandH < 0) continue;
        const golden = isGoldenZonePair(cur.ratio, nxt.ratio);
        const bandColor = golden ? '#f59e0b' : levelColorForRatio(nxt.ratio, accent);
        const alpha = golden ? Math.min(0.28, fillOpacity * 1.9) : fillOpacity;
        figures.push({
          type: 'rect',
          ignoreEvent: true,
          attrs: { x: xStart, y: bandTop, width, height: bandH },
          styles: { style: 'fill', color: withAlpha(bandColor, alpha) },
        });
      }
    }

    // Guide diagonal between anchor P1 and P2
    figures.push({
      type: 'line',
      attrs: { coordinates: [c0, c1] },
      styles: { color: withAlpha(accent, 0.75), size: 1, style: 'dashed', dashedValue: [4, 4] },
    });

    // Level lines + crisp labels
    for (const lvl of projected) {
      if (lvl.y < -20 || lvl.y > bounding.height + 20) continue;
      const color = levelColorForRatio(lvl.ratio, accent);
      const isGolden = Math.abs(lvl.ratio - 0.618) < 1e-4 || Math.abs(lvl.ratio - 0.65) < 1e-4;
      figures.push({
        type: 'line',
        attrs: {
          coordinates: [
            { x: xStart, y: lvl.y },
            { x: xStart + width, y: lvl.y },
          ],
        },
        styles: {
          color: withAlpha(color, isGolden ? 0.95 : 0.78),
          size: isGolden ? 1.5 : 1,
          style: lineStyle,
          dashedValue: [6, 4],
        },
      });
      figures.push({
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: xStart + 4,
          y: lvl.y - 2,
          text: `${lvl.label} (${formatOverlayPrice(chart, lvl.price)})`,
          baseline: 'bottom',
        },
        styles: {
          color,
          size: 10,
          backgroundColor: 'rgba(13, 17, 23, 0.78)',
          paddingLeft: 3,
          paddingRight: 3,
          paddingTop: 1,
          paddingBottom: 1,
          borderRadius: 2,
        },
      });
    }

    // Title badge (AI label or mode indicator)
    const badgeParts: string[] = [];
    if (overlay.extendData?.label) badgeParts.push(overlay.extendData.label);
    if (usedLogMode) badgeParts.push('LOG');
    if (cfg.reverse) badgeParts.push('鍙嶈浆');
    if (badgeParts.length > 0) {
      const topY = Math.min(...projected.map((p) => p.y));
      figures.push({
        type: 'text',
        ignoreEvent: true,
        attrs: { x: xStart + 4, y: Math.max(14, topY - 14), text: badgeParts.join(' 路 '), baseline: 'bottom' },
        styles: labelStyles(accent, '#0f172a'),
      });
    }

    return figures;
  },
};

/**
 * 3-point Trend-Based Fibonacci Extension (A -> B -> C).
 * Data-space projection only via `computeFibExtension` + `yAxis.convertToPixel`.
 */
export const proFibExtension: OverlayTemplate<DrawingExtendData> = {
  name: PRO_FIB_EXTENSION_OVERLAY,
  totalStep: 4,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ chart, coordinates, bounding, overlay, yAxis }): OverlayFigure[] => {
    if (!yAxis || coordinates.length < 2) return [];
    const [cA, cB, cC] = coordinates;
    const cfg = getOverlayConfig(overlay);
    const accent = cfg.color ?? overlay.extendData?.color ?? '#a78bfa';
    const lineStyle = cfg.lineStyle ?? 'solid';
    const extendRight = cfg.extendRight ?? true;
    const fillOpacity = cfg.fillOpacity ?? 0.06;

    const figures: OverlayFigure[] = [];

    // Trend skeleton A -> B (and B -> C when 3rd anchor exists)
    if (cA && cB) {
      figures.push({
        type: 'line',
        attrs: { coordinates: cC ? [cA, cB, cC] : [cA, cB] },
        styles: { color: withAlpha(accent, 0.85), size: 1.2, style: 'dashed', dashedValue: [5, 4] },
      });
    }

    const pA = overlay.points[0]?.value;
    const pB = overlay.points[1]?.value;
    const pC = overlay.points[2]?.value;
    if (!cC || typeof pA !== 'number' || typeof pB !== 'number' || typeof pC !== 'number') {
      return figures;
    }

    const { levels, usedLogMode } = computeFibExtension(pA, pB, pC, {
      ratios: cfg.ratios,
      logMode: cfg.logMode,
    });
    if (levels.length === 0) return figures;

    const xStart = Math.max(0, cC.x);
    const xEnd = extendRight ? bounding.width : Math.min(bounding.width, cC.x + 180);
    const width = Math.max(40, xEnd - xStart);

    const projected = levels
      .map((lvl) => ({ ...lvl, y: yAxis.convertToPixel(lvl.price) }))
      .filter((lvl) => Number.isFinite(lvl.y));

    // Subtle bands between adjacent extension targets
    if (fillOpacity > 0 && projected.length >= 2) {
      const sorted = [...projected].sort((a, b) => a.ratio - b.ratio);
      for (let i = 0; i < sorted.length - 1; i++) {
        const cur = sorted[i]!;
        const nxt = sorted[i + 1]!;
        const bandTop = Math.min(cur.y, nxt.y);
        const bandH = Math.abs(nxt.y - cur.y);
        if (bandH < 0.5 || bandTop > bounding.height || bandTop + bandH < 0) continue;
        figures.push({
          type: 'rect',
          ignoreEvent: true,
          attrs: { x: xStart, y: bandTop, width, height: bandH },
          styles: { style: 'fill', color: withAlpha(levelColorForRatio(nxt.ratio, accent), fillOpacity) },
        });
      }
    }

    for (const lvl of projected) {
      if (lvl.y < -20 || lvl.y > bounding.height + 20) continue;
      const color = levelColorForRatio(lvl.ratio, accent);
      const isKey = Math.abs(lvl.ratio - 1) < 1e-4 || Math.abs(lvl.ratio - 1.618) < 1e-4;
      figures.push({
        type: 'line',
        attrs: {
          coordinates: [
            { x: xStart, y: lvl.y },
            { x: xStart + width, y: lvl.y },
          ],
        },
        styles: {
          color: withAlpha(color, isKey ? 0.95 : 0.8),
          size: isKey ? 1.5 : 1,
          style: lineStyle,
          dashedValue: [6, 4],
        },
      });
      figures.push({
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: xStart + 4,
          y: lvl.y - 2,
          text: `EXT ${lvl.label} (${formatOverlayPrice(chart, lvl.price)})`,
          baseline: 'bottom',
        },
        styles: {
          color,
          size: 10,
          backgroundColor: 'rgba(13, 17, 23, 0.78)',
          paddingLeft: 3,
          paddingRight: 3,
          paddingTop: 1,
          paddingBottom: 1,
          borderRadius: 2,
        },
      });
    }

    const badgeParts: string[] = [];
    if (overlay.extendData?.label) badgeParts.push(overlay.extendData.label);
    if (usedLogMode) badgeParts.push('LOG');
    if (badgeParts.length > 0 && cA) {
      figures.push({
        type: 'text',
        ignoreEvent: true,
        attrs: { x: Math.max(4, cA.x), y: Math.max(14, cA.y - 8), text: badgeParts.join(' 路 '), baseline: 'bottom' },
        styles: labelStyles(accent, '#0f172a'),
      });
    }

    return figures;
  },
};

/**
 * 3-point Fibonacci Channel (A, B define slope; C defines width/offset).
 * Supports linear/log space projection, left/right extension, and ratio band fill.
 */
export const proFibChannel: OverlayTemplate<DrawingExtendData> = {
  name: PRO_FIB_CHANNEL_OVERLAY,
  totalStep: 4,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: true,
  createPointFigures: ({ chart, coordinates, bounding, overlay, xAxis, yAxis }): OverlayFigure[] => {
    if (!xAxis || !yAxis || coordinates.length < 2) return [];
    const [cA, cB, cC] = coordinates;
    const pA = overlay.points[0];
    const pB = overlay.points[1];
    const pC = overlay.points[2];
    const cfg = getOverlayConfig(overlay);
    const accent = cfg.color ?? overlay.extendData?.color ?? '#38bdf8';
    const lineStyle = cfg.lineStyle ?? 'solid';
    const extendLeft = Boolean(cfg.extendLeft);
    const extendRight = cfg.extendRight ?? true;
    const fillOpacity = cfg.fillOpacity ?? 0.07;

    if (!cA || !cB || !pA || !pB || typeof pA.value !== 'number' || typeof pB.value !== 'number') {
      return [];
    }

    // Preview baseline during step 2 before 3rd anchor C is placed
    if (!cC || !pC || typeof pC.value !== 'number') {
      return [
        {
          type: 'line',
          attrs: { coordinates: [cA, cB] },
          styles: { color: accent, size: 1.5, style: lineStyle, dashedValue: [6, 4] },
        },
      ];
    }

    const bars = chart.getDataList();
    const i1 = resolveAnchorBarIndex(pA, bars) ?? 0;
    const i2 = resolveAnchorBarIndex(pB, bars) ?? 0;
    const i3 = resolveAnchorBarIndex(pC, bars) ?? 0;
    if (i1 === i2) return [];

    const ch = computeFibChannel(
      { index: i1, price: pA.value },
      { index: i2, price: pB.value },
      { index: i3, price: pC.value },
      { preset: cfg.channelPreset ?? 'standard', ratios: cfg.ratios, logMode: cfg.logMode },
    );
    if (!ch.valid) return [];

    const lastIdx = Math.max(0, bars.length - 1);
    const leftBar = extendLeft ? Math.min(i1, i2, i3, xAxis.convertFromPixel(0)) : Math.min(i1, i2, i3);
    const rightBar = extendRight
      ? Math.max(i1, i2, i3, xAxis.convertFromPixel(bounding.width))
      : Math.max(i1, i2, i3);

    const xLeft = projectBarIndexToX(leftBar, lastIdx, (i) => xAxis.convertToPixel(i));
    const xRight = projectBarIndexToX(rightBar, lastIdx, (i) => xAxis.convertToPixel(i));
    if (!Number.isFinite(xLeft) || !Number.isFinite(xRight)) return [];

    const projectedLines = ch.lines
      .map((line) => {
        const yL = yAxis.convertToPixel(line.priceAtIndex(leftBar));
        const yR = yAxis.convertToPixel(line.priceAtIndex(rightBar));
        return { ...line, yL, yR };
      })
      .filter((l) => Number.isFinite(l.yL) && Number.isFinite(l.yR));

    const figures: OverlayFigure[] = [];

    // Translucent parallel band fills between adjacent channel ratios
    if (fillOpacity > 0 && projectedLines.length >= 2) {
      const sorted = [...projectedLines].sort((a, b) => a.ratio - b.ratio);
      for (let i = 0; i < sorted.length - 1; i++) {
        const cur = sorted[i]!;
        const nxt = sorted[i + 1]!;
        const bandColor = levelColorForRatio(nxt.ratio, accent);
        figures.push({
          type: 'polygon',
          ignoreEvent: true,
          attrs: {
            coordinates: [
              { x: xLeft, y: cur.yL },
              { x: xRight, y: cur.yR },
              { x: xRight, y: nxt.yR },
              { x: xLeft, y: nxt.yL },
            ],
          },
          styles: { style: 'fill', color: withAlpha(bandColor, fillOpacity) },
        });
      }
    }

    // Channel parallel lines + labels
    for (const line of projectedLines) {
      const color = levelColorForRatio(line.ratio, accent);
      const isEdge = Math.abs(line.ratio) < 1e-4 || Math.abs(line.ratio - 1) < 1e-4;
      figures.push({
        type: 'line',
        attrs: {
          coordinates: [
            { x: xLeft, y: line.yL },
            { x: xRight, y: line.yR },
          ],
        },
        styles: {
          color: withAlpha(color, isEdge ? 0.95 : 0.78),
          size: isEdge ? 1.5 : 1,
          style: lineStyle,
          dashedValue: [6, 4],
        },
      });
      if (line.yL >= -20 && line.yL <= bounding.height + 20) {
        const labelX = Math.max(4, Math.min(bounding.width - 56, xLeft + 4));
        figures.push({
          type: 'text',
          ignoreEvent: true,
          attrs: { x: labelX, y: line.yL - 2, text: line.label, baseline: 'bottom' },
          styles: {
            color,
            size: 10,
            backgroundColor: 'rgba(13, 17, 23, 0.76)',
            paddingLeft: 3,
            paddingRight: 3,
            paddingTop: 1,
            paddingBottom: 1,
            borderRadius: 2,
          },
        });
      }
    }

    // Label badge
    const badgeParts: string[] = [];
    if (overlay.extendData?.label) badgeParts.push(overlay.extendData.label);
    if (ch.usedLogMode) badgeParts.push('LOG');
    if (badgeParts.length > 0) {
      figures.push({
        type: 'text',
        ignoreEvent: true,
        attrs: { x: Math.max(4, cA.x), y: Math.max(14, cA.y - 10), text: badgeParts.join(' 路 '), baseline: 'bottom' },
        styles: labelStyles(accent, '#0f172a'),
      });
    }

    return figures;
  },
};

/**
 * 2-point Fibonacci Time Zone strictly calculated by K-line bar index (`dataIndex`),
 * supporting projection into the future blank area beyond `kLineDataList.length - 1`.
 */
export const proFibTimeZone: OverlayTemplate<DrawingExtendData> = {
  name: PRO_FIB_TIME_ZONE_OVERLAY,
  totalStep: 3,
  needDefaultPointFigure: true,
  needDefaultXAxisFigure: true,
  needDefaultYAxisFigure: false,
  createPointFigures: ({ chart, coordinates, bounding, overlay, xAxis }): OverlayFigure[] => {
    if (!xAxis || coordinates.length < 2) return [];
    const p0 = overlay.points[0];
    const p1 = overlay.points[1];
    if (!p0 || !p1) return [];

    const bars = chart.getDataList();
    const i1 = resolveAnchorBarIndex(p0, bars);
    const i2 = resolveAnchorBarIndex(p1, bars);
    if (i1 === null || i2 === null || i1 === i2) return [];

    const cfg = getOverlayConfig(overlay);
    const accent = cfg.color ?? overlay.extendData?.color ?? '#f59e0b';
    const lineStyle = cfg.lineStyle ?? 'dashed';
    const fillOpacity = cfg.fillOpacity ?? 0.04;
    const lastIdx = Math.max(0, bars.length - 1);

    const marks = computeFibTimeZones(i1, i2, {
      sequence: cfg.timeSequence,
      lastBarIndex: lastIdx,
      maxFutureOffset: 300,
    });
    if (marks.length === 0) return [];

    const projected = marks
      .map((m) => ({
        ...m,
        x: projectBarIndexToX(m.barIndex, lastIdx, (idx) => xAxis.convertToPixel(idx)),
      }))
      .filter((m) => Number.isFinite(m.x) && m.x >= -20 && m.x <= bounding.width + 20);

    const figures: OverlayFigure[] = [];

    // Subtle alternating vertical zone bands
    if (fillOpacity > 0 && projected.length >= 2) {
      for (let i = 0; i < projected.length - 1; i++) {
        if (i % 2 === 1) continue;
        const x0 = Math.max(0, Math.min(bounding.width, projected[i]!.x));
        const x1 = Math.max(0, Math.min(bounding.width, projected[i + 1]!.x));
        if (x1 <= x0) continue;
        figures.push({
          type: 'rect',
          ignoreEvent: true,
          attrs: { x: x0, y: 0, width: x1 - x0, height: bounding.height },
          styles: { style: 'fill', color: withAlpha(accent, fillOpacity) },
        });
      }
    }

    for (const m of projected) {
      if (m.x < 0 || m.x > bounding.width) continue;
      const isKey = m.fib === 0 || m.fib === 1 || m.fib === 8 || m.fib === 13 || m.fib === 21 || m.fib === 34;
      const color = m.isFuture ? '#38bdf8' : accent;
      figures.push({
        type: 'line',
        attrs: {
          coordinates: [
            { x: m.x, y: 0 },
            { x: m.x, y: bounding.height },
          ],
        },
        styles: {
          color: withAlpha(color, isKey ? 0.9 : 0.65),
          size: isKey ? 1.3 : 1,
          style: lineStyle,
          dashedValue: [5, 4],
        },
      });
      figures.push({
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: m.x + 2,
          y: 12,
          text: m.isFuture ? `${m.label}*` : m.label,
          baseline: 'top',
        },
        styles: labelStyles(m.isFuture ? '#0284c7' : color, m.isFuture ? '#ffffff' : '#0f172a'),
      });
    }

    return figures;
  },
};
