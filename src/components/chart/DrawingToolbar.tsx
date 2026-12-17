'use client';

import {
  AlignJustify,
  Eraser,
  Magnet,
  Minus,
  MousePointer2,
  MoveUpRight,
  Slash,
  Square,
  Trash2,
} from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import type { DrawingToolId } from '@/lib/chart/constants';
import { useChartStore } from '@/lib/store/chartStore';

const TOOLS: Array<{
  id: DrawingToolId;
  label: string;
  icon: typeof MousePointer2;
}> = [
  { id: 'pointer', label: '选择 / 指针 (Esc)', icon: MousePointer2 },
  { id: 'hline', label: '水平线 (点击 1 次)', icon: Minus },
  { id: 'segment', label: '趋势线段 (点击 2 次)', icon: Slash },
  { id: 'ray', label: '趋势射线 (点击 2 次)', icon: MoveUpRight },
  { id: 'rect', label: '价格区间矩形 (点击 2 次)', icon: Square },
  { id: 'fib', label: '斐波那契回调 (点击 2 次)', icon: AlignJustify },
];

export function DrawingToolbar() {
  const activeTool = useChartStore((s) => s.activeDrawingTool);
  const magnetEnabled = useChartStore((s) => s.magnetEnabled);
  const selectedId = useChartStore((s) => s.selectedUserOverlayId);
  const userOverlayCount = useChartStore((s) => s.userOverlayCount);
  const ready = useChartStore((s) => s.ready);
  const setActiveTool = useChartStore((s) => s.setActiveDrawingTool);
  const setMagnetEnabled = useChartStore((s) => s.setMagnetEnabled);

  const { getController } = useChartController();

  const handleSelectTool = (tool: DrawingToolId) => {
    const ctl = getController();
    if (!ctl) return;
    if (tool === 'pointer') {
      ctl.cancelPendingDrawing();
      setActiveTool('pointer');
      return;
    }
    setActiveTool(tool);
    ctl.startUserDrawing(tool);
  };

  const toggleMagnet = () => {
    const next = !magnetEnabled;
    setMagnetEnabled(next);
    getController()?.setMagnetMode(next);
  };

  const handleDeleteSelected = () => {
    getController()?.deleteSelectedUserOverlay();
  };

  const handleClearUser = () => {
    getController()?.clearUserDrawings();
    setActiveTool('pointer');
  };

  return (
    <div
      data-testid="drawing-toolbar"
      className="flex w-10 shrink-0 flex-col items-center gap-1 border-r border-slate-800/90 bg-[#111622] py-2 text-slate-400"
    >
      {TOOLS.map((t) => {
        const Icon = t.icon;
        const active = activeTool === t.id;
        return (
          <button
            key={t.id}
            type="button"
            disabled={!ready}
            onClick={() => handleSelectTool(t.id)}
            title={t.label}
            aria-label={t.label}
            data-testid={`draw-tool-${t.id}`}
            className={`flex h-8 w-8 items-center justify-center rounded-md transition disabled:opacity-40 ${
              active
                ? 'bg-sky-500/25 text-sky-300 ring-1 ring-sky-500/60'
                : 'hover:bg-slate-800/90 hover:text-slate-100'
            }`}
          >
            <Icon className="h-4 w-4" />
          </button>
        );
      })}

      <div className="my-1 h-px w-6 bg-slate-800" />

      {/* Magnet snap toggle */}
      <button
        type="button"
        disabled={!ready}
        onClick={toggleMagnet}
        title={magnetEnabled ? '磁吸已开启（吸附 OHLC）' : '开启 K 线磁吸吸附'}
        aria-label="磁吸开关"
        data-testid="draw-tool-magnet"
        data-active={magnetEnabled ? 'true' : 'false'}
        className={`flex h-8 w-8 items-center justify-center rounded-md transition disabled:opacity-40 ${
          magnetEnabled
            ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/50'
            : 'hover:bg-slate-800/90 hover:text-slate-100'
        }`}
      >
        <Magnet className="h-4 w-4" />
      </button>

      {/* Delete selected */}
      <button
        type="button"
        disabled={!ready || !selectedId}
        onClick={handleDeleteSelected}
        title="删除选中的手绘线 (Delete)"
        aria-label="删除选中手绘线"
        data-testid="draw-tool-delete"
        className="flex h-8 w-8 items-center justify-center rounded-md transition hover:bg-rose-500/20 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-30"
      >
        <Trash2 className="h-4 w-4" />
      </button>

      {/* Clear all user drawings */}
      <button
        type="button"
        disabled={!ready || userOverlayCount === 0}
        onClick={handleClearUser}
        title="清空当前标的所有手绘线（不影响 AI 画线）"
        aria-label="清空手绘线"
        data-testid="clear-user-drawings"
        className="relative flex h-8 w-8 items-center justify-center rounded-md transition hover:bg-amber-500/20 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-30"
      >
        <Eraser className="h-4 w-4" />
        {userOverlayCount > 0 && (
          <span
            data-testid="user-overlay-count"
            className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-sky-500 px-1 text-[9px] font-bold text-slate-950"
          >
            {userOverlayCount}
          </span>
        )}
      </button>
    </div>
  );
}
