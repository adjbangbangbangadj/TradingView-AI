'use client';

import { useCallback, useEffect, useRef } from 'react';
import { registerIndicator, registerOverlay, type Chart } from 'klinecharts';
import { fairValueGaps, riskLevels, volumeWeightedPrices } from '@/lib/indicators/priceStudies';
import { useStudyStore } from '@/lib/store/studyStore';
import { useMarketStore } from '@/lib/store/marketStore';
import { getPrecisionForInstrument } from '@/lib/market/catalog';

const RISK = 'studioRiskTargets';
const PANE = 'candle_pane';
const FVG = 'StudioFVG';
const VWAP = 'StudioVWAP';
let installed = false;

function precision() {
  const { market, symbol } = useMarketStore.getState();
  return getPrecisionForInstrument(market, symbol).price;
}

function drawStudy(chart: Chart, ctx: CanvasRenderingContext2D, width: number, height: number, gaps: boolean) {
  const bars = chart.getDataList();
  if (!bars.length) return;
  const { filled, resetHour } = useStudyStore.getState();
  const { market, timeframe } = useMarketStore.getState();
  const xy = (dataIndex: number, value: number) => {
    const point = chart.convertToPixel({ dataIndex, value }, { paneId: PANE });
    return (Array.isArray(point) ? point[0] : point) as { x: number; y: number };
  };
  ctx.save();
  ctx.setLineDash([]);
  ctx.font = '11px sans-serif';
  ctx.textBaseline = 'middle';
  if (gaps) {
    const zones = fairValueGaps(bars);
    let count = 0;
    for (const zone of zones) {
      if (zone.to !== null && !filled) continue;
      const a = xy(zone.from - 2, zone.high);
      const b = xy(zone.to ?? bars.length - 1, zone.low);
      const left = Math.max(0, a.x);
      const right = zone.to === null ? width : Math.min(width, b.x);
      if (right <= left || a.y > height || b.y < 0) continue;
      const color = zone.up ? '#2dd4bf' : '#fb7185';
      ctx.fillStyle = color + (zone.to === null ? '22' : '10');
      ctx.strokeStyle = color + (zone.to === null ? '90' : '42');
      const h = Math.max(b.y - a.y, 1);
      ctx.fillRect(left, a.y, right - left, h);
      ctx.strokeRect(left, a.y, right - left, h);
      if (right - left > 55 && h > 12 && zone.to === null) {
        ctx.fillStyle = color;
        ctx.fillText(zone.up ? 'FVG +' : 'FVG −', right - 44, a.y + h / 2);
      }
      if (++count === 32) break;
    }
  } else {
    const visible = chart.getVisibleRange();
    const start = Math.max(0, Math.floor(visible.from) - 1);
    const end = Math.min(bars.length, Math.ceil(visible.to) + 1);
    const daily = timeframe === '1d';
    const offset = 0;
    const line = volumeWeightedPrices(bars, (8 - resetHour) * 60, daily);
    ctx.beginPath();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#fbbf24';
    let day = NaN;
    for (let i = Math.max(offset, start); i < end; ++i) {
      const row = line[i - offset]!;
      if (row.value === null) continue;
      const pt = xy(i, row.value);
      if (day === row.day) ctx.lineTo(pt.x, pt.y);
      else ctx.moveTo(pt.x, pt.y);
      day = row.day;
    }
    ctx.stroke();
    const value = line.at(-1)?.value;
    ctx.fillStyle = '#fbbf24';
    const type = market === 'mt5' ? ' · Tick 量' : '';
    const period = daily ? '月' : '日';
    const partial = line[0]?.day === line.at(-1)?.day ? ' · 仅已加载区间' : '';
    const lastPoint = value == null ? null : xy(bars.length - 1, value);
    const outside = lastPoint && lastPoint.y < 0 ? ' ↑' : lastPoint && lastPoint.y > height ? ' ↓' : '';
    ctx.fillText(period + ' VWAP ' + (value == null ? '无有效成交量' : value.toFixed(precision()) + outside) + type + partial, 12, 62);
  }
  ctx.restore();
}

function registerStudies() {
  if (installed) return;
  for (const name of [FVG, VWAP]) {
    registerIndicator({
      name, shortName: '', series: 'price',
      figures: name === VWAP ? [{ key: 'weighted', type: 'line' }] : [],
      calc: bars => {
        if (name !== VWAP) return [];
        const { resetHour } = useStudyStore.getState();
        const daily = useMarketStore.getState().timeframe === '1d';
        return volumeWeightedPrices(bars, (8 - resetHour) * 60, daily)
          .map(row => row.value === null ? {} : { weighted: row.value });
      },
      draw: ({ chart, ctx, bounding }) => {
        drawStudy(chart, ctx, bounding.width, bounding.height, name === FVG);
        return true;
      },
    });
  }
  registerOverlay({
    name: RISK, totalStep: 3, needDefaultPointFigure: true,
    needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ overlay, coordinates, bounding, yAxis }) => {
      const entry = overlay.points[0]?.value;
      const stop = overlay.points[1]?.value;
      if (entry == null || stop == null || !coordinates[1] || !yAxis) return [];
      const x = Math.max(0, Math.min(coordinates[0]!.x, coordinates[1].x));
      const edge = bounding.width - 4;
      const decimals = precision();
      const levels = riskLevels(Number(entry.toFixed(decimals)), Number(stop.toFixed(decimals)))
        .map(level => ({ ...level, y: yAxis.convertToPixel(level.price) }))
        .filter(l => l.y >= 0 && l.y <= bounding.height).sort((a,b) => a.y - b.y);
      const figures = [];
      let labelY = -10;
      const tags = levels.map(l => (labelY = Math.max(l.y, labelY + 16)));
      for (let i = tags.length - 1; i >= 0; --i) {
        tags[i] = Math.min(tags[i]!, i === tags.length - 1 ? bounding.height - 9 : tags[i + 1]! - 16);
      }
      const labelX = edge - 5;
      for (let i = 0; i < levels.length; ++i) {
        const { ratio, label, price, y } = levels[i]!;
        const color = ratio < 0 ? '#fb7185' : ratio === 0 ? '#e2e8f0' :
          label.startsWith('TP2') ? '#a78bfa' : label.startsWith('TP1') ? '#2dd4bf' : '#60a5fa';
        const caption = (ratio === 0 ? (entry > stop ? '多单 ' : '空单 ') : '') + label + '   ' + price.toFixed(decimals);
        const tagY = Math.max(8, tags[i]!);
        const bend = labelX - 158;
        figures.push({ type: 'line', attrs: { coordinates: [{ x, y }, { x: Math.max(x, bend - 12), y },
          { x: Math.max(x, bend), y: tagY }, { x: edge, y: tagY }] }, styles: { color, size: 1 } });
        figures.push({ type: 'text', attrs: { x: labelX, y: tagY, text: caption, align: 'right', baseline: 'middle' },
          styles: { color, size: 11, backgroundColor: '#111827', paddingLeft: 4, paddingRight: 4, paddingTop: 1, paddingBottom: 1 } });
      }
      figures.push({ type: 'line', attrs: { coordinates: coordinates.slice(0, 2) }, styles: { color: '#94a3b8', size: 1 } });
      return figures;
    },
  });
  installed = true;
}

function connect(chart: Chart) {
  registerStudies();
  const store = useStudyStore;
  let pending: string | null = null;
  const finish = () => { pending = null; store.setState({ drawing: false }); return true; };
  const cancel = () => {
    if (pending) chart.removeOverlay({ id: pending });
    finish();
  };
  const clear = () => { cancel(); chart.removeOverlay({ name: RISK }); };
  const draw = () => {
    cancel();
    const id = chart.createOverlay({ name: RISK, paneId: PANE, onDrawEnd: finish, onRemoved: finish });
    pending = typeof id === 'string' ? id : null;
    store.setState({ drawing: !!pending });
  };
  const refresh = (name: string, active: boolean) => {
    chart.removeIndicator({ name, paneId: PANE });
    if (active) chart.createIndicator({ name, paneId: PANE }, true);
  };
  const initial = store.getState();
  if (initial.fvg) refresh(FVG, true);
  if (initial.vwap) refresh(VWAP, true);
  store.setState({ ready: true, draw, clear, cancel });
  const stop = store.subscribe((s, old) => {
    if (s.fvg !== old.fvg || s.filled !== old.filled) refresh(FVG, s.fvg);
    if (s.vwap !== old.vwap || s.resetHour !== old.resetHour) refresh(VWAP, s.vwap);
  });
  const unwatch = useMarketStore.subscribe((s, old) => {
    if (s.market !== old.market || s.symbol !== old.symbol) clear();
    else if (s.timeframe !== old.timeframe && pending) cancel();
  });
  const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && pending) cancel(); };
  window.addEventListener('keydown', escape);
  return () => {
    stop();
    unwatch();
    window.removeEventListener('keydown', escape);
    if (store.getState().draw === draw) store.setState({ ready: false, drawing: false, draw: undefined, clear: undefined, cancel: undefined });
  };
}

export function usePriceStudies() {
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  return useCallback((chart: Chart) => {
    cleanup.current?.();
    cleanup.current = connect(chart);
  }, []);
}
