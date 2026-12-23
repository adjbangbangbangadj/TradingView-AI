import type { Chart, Overlay } from 'klinecharts';
import type { DrawingConfig, DrawingExtendData } from '../constants';

export function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export const labelStyles = (color: string, textColor = '#ffffff') => ({
  style: 'fill',
  color: textColor,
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

export function getPrecisionForChart(chart: Chart, fallbackPrice?: number): number {
  const symPrec = chart.getSymbol?.()?.pricePrecision;
  if (typeof symPrec === 'number' && Number.isFinite(symPrec) && symPrec >= 0 && symPrec <= 10) {
    return symPrec;
  }
  const p = Math.abs(fallbackPrice ?? 1);
  if (p >= 1000) return 2;
  if (p >= 10) return 3;
  if (p >= 1) return 4;
  return 6;
}

export function formatOverlayPrice(chart: Chart, price: number): string {
  if (!Number.isFinite(price)) return '--';
  const decimals = getPrecisionForChart(chart, price);
  return price.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(decimals, 2),
    maximumFractionDigits: decimals,
  });
}

export function getOverlayConfig(overlay: Overlay<DrawingExtendData>): DrawingConfig {
  return overlay.extendData?.config ?? {};
}

export function levelColorForRatio(ratio: number, accentColor: string): string {
  if (ratio === 0 || ratio === 1) return '#94a3b8';
  if (Math.abs(ratio - 0.618) < 1e-4 || Math.abs(ratio - 0.65) < 1e-4 || Math.abs(ratio - 0.705) < 1e-4) {
    return '#f59e0b';
  }
  if (Math.abs(ratio - 0.5) < 1e-4) return '#10b981';
  if (Math.abs(ratio - 0.382) < 1e-4 || Math.abs(ratio - 0.236) < 1e-4) return '#38bdf8';
  if (Math.abs(ratio - 0.786) < 1e-4) return '#a78bfa';
  if (ratio < 0 || ratio > 1) return '#f43f5e';
  return accentColor;
}

export function isGoldenZonePair(r1: number, r2: number): boolean {
  const lo = Math.min(r1, r2);
  const hi = Math.max(r1, r2);
  return lo >= 0.49 && hi <= 0.71 && (Math.abs(lo - 0.618) < 0.02 || Math.abs(hi - 0.618) < 0.02 || (lo <= 0.618 && hi >= 0.618));
}
