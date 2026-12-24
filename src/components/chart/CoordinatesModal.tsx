'use client';

import { useEffect, useState } from 'react';
import { Crosshair, X } from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import {
  HARMONIC_ABCD_OVERLAY,
  HARMONIC_XABCD_OVERLAY,
  POSITION_PLAN_OVERLAY,
  PRO_FIB_CHANNEL_OVERLAY,
  PRO_FIB_EXTENSION_OVERLAY,
  TEXT_CALLOUT_OVERLAY,
  type UserOverlayKind,
} from '@/lib/chart/constants';
import { drawingKindLabel, type PersistedPoint } from '@/lib/chart/userDrawings';
import { useChartStore } from '@/lib/store/chartStore';

function toDateTimeLocal(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDateTimeLocal(str: string, fallback: number): number {
  if (!str) return fallback;
  const parsed = new Date(str).getTime();
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function pointLabel(kind: UserOverlayKind, idx: number): string {
  if (kind === POSITION_PLAN_OVERLAY) return ['Entry 入场', 'TP 止盈', 'SL 止损'][idx] ?? `P${idx + 1}`;
  if (kind === PRO_FIB_EXTENSION_OVERLAY || kind === PRO_FIB_CHANNEL_OVERLAY) {
    return ['点 A', '点 B', '点 C'][idx] ?? `P${idx + 1}`;
  }
  if (kind === HARMONIC_ABCD_OVERLAY) return ['A', 'B', 'C', 'D'][idx] ?? `P${idx + 1}`;
  if (kind === HARMONIC_XABCD_OVERLAY) return ['X', 'A', 'B', 'C', 'D'][idx] ?? `P${idx + 1}`;
  if (kind === TEXT_CALLOUT_OVERLAY) return idx === 0 ? '箭头指向' : '文本卡片';
  return `锚点 P${idx + 1}`;
}

export function CoordinatesModal() {
  const targetId = useChartStore((s) => s.coordinatesTargetId);
  const selected = useChartStore((s) => s.selectedOverlay);
  const setTargetId = useChartStore((s) => s.setCoordinatesTargetId);
  const { getController } = useChartController();

  const [draftPoints, setDraftPoints] = useState<Array<{ price: string; time: string; origTs: number }>>([]);
  const [error, setError] = useState<string | null>(null);

  const active = targetId && selected?.id === targetId ? selected : null;

  useEffect(() => {
    if (!active) {
      setDraftPoints([]);
      setError(null);
      return;
    }
    setDraftPoints(
      active.points.map((p) => ({
        price: String(p.value),
        time: toDateTimeLocal(p.timestamp),
        origTs: p.timestamp,
      })),
    );
    setError(null);
  }, [active?.id, active?.points.length]);

  useEffect(() => {
    if (!targetId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setTargetId(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [targetId, setTargetId]);

  if (!targetId || !active) return null;

  const updateRow = (idx: number, patch: Partial<{ price: string; time: string }>) => {
    setDraftPoints((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
    setError(null);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const ctl = getController();
    if (!ctl) return;
    const parsed: PersistedPoint[] = [];
    for (const row of draftPoints) {
      const value = Number(row.price);
      if (!Number.isFinite(value) || value <= 0) {
        setError('所有锚点价格必须是大于 0 的有效数值。');
        return;
      }
      parsed.push({
        timestamp: fromDateTimeLocal(row.time, row.origTs),
        value,
      });
    }
    const receipt = ctl.updateOverlayPoints(active.id, parsed);
    if (!receipt.ok) {
      setError(receipt.reason ?? '更新坐标失败');
      return;
    }
    setTargetId(null);
  };

  return (
    <div
      data-modal-open="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setTargetId(null);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="精确坐标编辑"
        data-testid="coordinates-modal"
        className="w-full max-w-md rounded-xl border border-slate-700 bg-[#121826] p-4 text-xs text-slate-200 shadow-2xl"
      >
        <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-2">
          <div className="flex items-center gap-1.5 font-semibold text-slate-100">
            <Crosshair className="h-4 w-4 text-sky-400" />
            <span>
              精确坐标 · {active.config.name || drawingKindLabel(active.name, active.config.side)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setTargetId(null)}
            data-testid="coords-close"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-2.5">
          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {draftPoints.map((row, idx) => (
              <div
                key={idx}
                className="grid grid-cols-[76px_1fr_1fr] items-center gap-2 rounded-md border border-slate-800 bg-slate-900/60 p-2"
              >
                <span className="truncate font-medium text-slate-300">
                  {pointLabel(active.name, idx)}
                </span>
                <label className="space-y-0.5">
                  <span className="text-[9px] text-slate-500">价格</span>
                  <input
                    type="number"
                    step="any"
                    data-testid={`coords-price-${idx}`}
                    value={row.price}
                    onChange={(e) => updateRow(idx, { price: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-100 focus:border-sky-400 focus:outline-none"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[9px] text-slate-500">时间</span>
                  <input
                    type="datetime-local"
                    data-testid={`coords-time-${idx}`}
                    value={row.time}
                    onChange={(e) => updateRow(idx, { time: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-[10px] text-slate-200 focus:border-sky-400 focus:outline-none"
                  />
                </label>
              </div>
            ))}
          </div>

          {error && (
            <div
              data-testid="coords-error"
              className="rounded border border-rose-500/40 bg-rose-950/60 px-2.5 py-1.5 text-[11px] text-rose-200"
            >
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setTargetId(null)}
              className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="coords-submit"
              className="rounded-md bg-sky-600 px-3 py-1.5 font-semibold text-white hover:bg-sky-500"
            >
              应用坐标
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
