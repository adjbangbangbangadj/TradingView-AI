'use client';

import type { MeasureStats } from '@/lib/chart/fibonacciMath';

export interface ShiftMeasureState {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  stats: MeasureStats;
  pinned: boolean;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0m';
  const totalMin = Math.round(ms / 60_000);
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h < 24) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh > 0 ? `${d}d ${rh}h` : `${d}d`;
}

function formatVol(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return '--';
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(2)}K`;
  return v.toFixed(2);
}

/**
 * Ephemeral Shift+Drag measure ruler rendered strictly as a lightweight
 * pointer-events-none overlay. Never writes to `klinecharts`, `localStorage`,
 * or the undo/redo history stack.
 */
export function ShiftMeasureOverlay({ state }: { state: ShiftMeasureState | null }) {
  if (!state) return null;
  const left = Math.min(state.startX, state.endX);
  const top = Math.min(state.startY, state.endY);
  const width = Math.max(2, Math.abs(state.endX - state.startX));
  const height = Math.max(2, Math.abs(state.endY - state.startY));
  const isUp = state.stats.priceDiff >= 0;
  const accent = isUp ? '#10b981' : '#f43f5e';
  const bg = isUp ? 'rgba(16, 185, 129, 0.14)' : 'rgba(244, 63, 94, 0.14)';
  const sign = isUp ? '+' : '';
  const pct = state.stats.priceDiffPct !== null ? `${sign}${state.stats.priceDiffPct.toFixed(2)}%` : 'NA';
  const diff = `${sign}${state.stats.priceDiff.toFixed(2)}`;

  const badgeLeft = left + width / 2;
  const badgeTop = isUp ? Math.max(8, top - 44) : top + height + 8;

  return (
    <div
      data-testid="shift-measure-overlay"
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
    >
      <div
        style={{
          left,
          top,
          width,
          height,
          backgroundColor: bg,
          border: `1px dashed ${accent}`,
        }}
        className="absolute rounded-sm"
      />
      <div
        style={{ left: badgeLeft, top: badgeTop, borderColor: accent }}
        className="absolute -translate-x-1/2 rounded-md border bg-[#0f172a]/95 px-2.5 py-1 text-[10px] leading-tight text-slate-100 shadow-xl backdrop-blur"
      >
        <div className="font-mono font-semibold" style={{ color: accent }}>
          {diff} ({pct})
        </div>
        <div className="font-mono text-slate-300">
          {state.stats.barCount} 根 · {formatDuration(state.stats.durationMs)} · 量 {formatVol(state.stats.totalVolume)}
        </div>
        {state.pinned && (
          <div className="text-[9px] text-slate-500">点击空白处或按 Esc 关闭</div>
        )}
      </div>
    </div>
  );
}
