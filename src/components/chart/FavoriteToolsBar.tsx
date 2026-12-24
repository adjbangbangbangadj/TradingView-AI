'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, GripVertical, Star } from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import { TOOL_DEF_BY_ID } from './drawingToolMeta';
import type { DrawingToolId } from '@/lib/chart/constants';
import { useChartStore } from '@/lib/store/chartStore';

export function FavoriteToolsBar({ containerRef }: { containerRef: React.RefObject<HTMLDivElement | null> }) {
  const favorites = useChartStore((s) => s.favoriteTools);
  const pos = useChartStore((s) => s.favoritesBarPos);
  const collapsed = useChartStore((s) => s.favoritesCollapsed);
  const activeTool = useChartStore((s) => s.activeDrawingTool);
  const ready = useChartStore((s) => s.ready);
  const setActiveTool = useChartStore((s) => s.setActiveDrawingTool);
  const setPos = useChartStore((s) => s.setFavoritesBarPos);
  const setCollapsed = useChartStore((s) => s.setFavoritesCollapsed);
  const { getController } = useChartController();

  const barRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [livePos, setLivePos] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      const box = containerRef.current?.getBoundingClientRect();
      const bar = barRef.current?.getBoundingClientRect();
      if (!drag || !box) return;
      const maxX = Math.max(8, box.width - (bar?.width ?? 120) - 8);
      const maxY = Math.max(8, box.height - (bar?.height ?? 32) - 8);
      const nextX = Math.max(8, Math.min(maxX, drag.origX + (e.clientX - drag.startX)));
      const nextY = Math.max(8, Math.min(maxY, drag.origY + (e.clientY - drag.startY)));
      setLivePos({ x: Math.round(nextX), y: Math.round(nextY) });
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      setLivePos((cur) => {
        if (cur) setPos(cur);
        return null;
      });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
  }, [containerRef, setPos]);

  if (favorites.length === 0) return null;

  const effectivePos = livePos ?? pos;
  const style: React.CSSProperties = effectivePos
    ? { left: effectivePos.x, top: effectivePos.y }
    : { left: 8, top: 64 };

  const startDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const cur = effectivePos ?? { x: 8, y: 64 };
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: cur.x,
      origY: cur.y,
    };
  };

  const selectTool = (tool: DrawingToolId) => {
    if (tool === 'pointer') return;
    const ctl = getController();
    if (!ctl) return;
    setActiveTool(tool);
    ctl.startUserDrawing(tool);
  };

  return (
    <div
      ref={barRef}
      style={style}
      data-testid="favorites-floating-bar"
      className="pointer-events-auto absolute z-20 flex items-center gap-0.5 rounded-lg border border-slate-700/90 bg-[#121826]/92 px-1 py-1 text-slate-300 shadow-xl backdrop-blur"
    >
      <button
        type="button"
        onMouseDown={startDrag}
        title="拖动收藏栏位置"
        aria-label="拖动收藏栏"
        data-testid="favorites-drag-handle"
        className="flex h-6 w-4 cursor-grab items-center justify-center rounded text-slate-500 hover:text-slate-200 active:cursor-grabbing"
      >
        <GripVertical className="h-3 w-3" />
      </button>

      {!collapsed &&
        favorites.map((toolId) => {
          const def = TOOL_DEF_BY_ID[toolId];
          if (!def) return null;
          const Icon = def.icon;
          const active = activeTool === toolId;
          return (
            <button
              key={toolId}
              type="button"
              disabled={!ready}
              onClick={() => selectTool(toolId)}
              title={def.label}
              aria-label={def.label}
              data-testid={`fav-tool-${toolId}`}
              className={`flex h-6 items-center gap-1 rounded px-1.5 text-[10px] transition disabled:opacity-40 ${
                active
                  ? 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-500/60'
                  : `hover:bg-slate-800 hover:text-white ${def.accent ?? ''}`
              }`}
            >
              <Icon className="h-3 w-3 shrink-0" />
            </button>
          );
        })}

      <button
        type="button"
        onClick={() => setCollapsed(!collapsed)}
        title={collapsed ? '展开常用收藏工具' : '折叠收藏栏'}
        aria-label={collapsed ? '展开收藏栏' : '折叠收藏栏'}
        data-testid="favorites-collapse-btn"
        className="flex h-6 items-center gap-0.5 rounded px-1 text-amber-400 hover:bg-slate-800"
      >
        <Star className="h-3 w-3 fill-amber-400/80" />
        {collapsed ? <ChevronDown className="h-2.5 w-2.5" /> : <ChevronUp className="h-2.5 w-2.5" />}
      </button>
    </div>
  );
}
