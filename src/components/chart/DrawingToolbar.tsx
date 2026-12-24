'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Eraser,
  Layers,
  Magnet,
  Redo2,
  Repeat2,
  Star,
  Trash2,
  Undo2,
} from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import {
  ANNOT_GROUP,
  BASIC_TOOLS,
  FIB_GROUP,
  HARMONIC_GROUP,
  TRADE_TOOLS,
  VOLUME_GROUP,
  type DrawingToolDef,
} from './drawingToolMeta';
import type { DrawingToolId } from '@/lib/chart/constants';
import type { MagnetMode } from '@/lib/chart/fibonacciMath';
import { useChartStore } from '@/lib/store/chartStore';

const NEXT_MAGNET: Record<MagnetMode, MagnetMode> = {
  off: 'weak',
  weak: 'strong',
  strong: 'off',
};

const MAGNET_TITLE: Record<MagnetMode, string> = {
  off: '磁铁：关闭（点击切换为弱磁铁）',
  weak: '磁铁：弱磁铁（靠近 K 线吸附 OHLC，点击切换为强磁铁）',
  strong: '磁铁：强磁铁（强制吸附最近 OHLC，点击关闭）',
};

type GroupKey = 'fib' | 'harmonic' | 'volume' | 'annot';

export function DrawingToolbar() {
  const activeTool = useChartStore((s) => s.activeDrawingTool);
  const magnetMode = useChartStore((s) => s.magnetMode);
  const selectedId = useChartStore((s) => s.selectedUserOverlayId);
  const selectedOverlay = useChartStore((s) => s.selectedOverlay);
  const userOverlayCount = useChartStore((s) => s.userOverlayCount);
  const ready = useChartStore((s) => s.ready);
  const stayInDrawingMode = useChartStore((s) => s.stayInDrawingMode);
  const canUndo = useChartStore((s) => s.canUndo);
  const canRedo = useChartStore((s) => s.canRedo);
  const objectTreeOpen = useChartStore((s) => s.objectTreeOpen);
  const favoriteTools = useChartStore((s) => s.favoriteTools);
  const setActiveTool = useChartStore((s) => s.setActiveDrawingTool);
  const setMagnetMode = useChartStore((s) => s.setMagnetMode);
  const setStayInDrawingMode = useChartStore((s) => s.setStayInDrawingMode);
  const toggleObjectTree = useChartStore((s) => s.toggleObjectTree);
  const toggleFavoriteTool = useChartStore((s) => s.toggleFavoriteTool);

  const [lastToolByGroup, setLastToolByGroup] = useState<Record<GroupKey, DrawingToolId>>({
    fib: 'fib',
    harmonic: 'harmonicXABCD',
    volume: 'frvp',
    annot: 'zoneBox',
  });
  const [openMenu, setOpenMenu] = useState<{ key: GroupKey; top: number; left: number } | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);

  const { getController, undoDrawings, redoDrawings } = useChartController();

  useEffect(() => {
    if (!openMenu) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (toolbarRef.current && !toolbarRef.current.contains(target)) {
        const menuEl = document.querySelector(`[data-testid="draw-group-${openMenu.key}-menu"]`);
        if (!menuEl || !menuEl.contains(target)) setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  const handleSelectTool = (tool: DrawingToolId) => {
    const ctl = getController();
    if (!ctl) return;
    setOpenMenu(null);
    if (tool === 'pointer') {
      ctl.cancelPendingDrawing();
      setActiveTool('pointer');
      return;
    }
    if (FIB_GROUP.some((t) => t.id === tool)) setLastToolByGroup((p) => ({ ...p, fib: tool }));
    if (HARMONIC_GROUP.some((t) => t.id === tool)) setLastToolByGroup((p) => ({ ...p, harmonic: tool }));
    if (VOLUME_GROUP.some((t) => t.id === tool)) setLastToolByGroup((p) => ({ ...p, volume: tool }));
    if (ANNOT_GROUP.some((t) => t.id === tool)) setLastToolByGroup((p) => ({ ...p, annot: tool }));
    setActiveTool(tool);
    ctl.startUserDrawing(tool);
  };

  const openGroupMenu = (key: GroupKey, anchorEl: HTMLElement) => {
    if (openMenu?.key === key) {
      setOpenMenu(null);
      return;
    }
    const r = anchorEl.getBoundingClientRect();
    setOpenMenu({
      key,
      top: Math.min(window.innerHeight - 190, Math.max(8, r.top)),
      left: r.right + 4,
    });
  };

  const cycleMagnet = () => {
    const next = NEXT_MAGNET[magnetMode];
    setMagnetMode(next);
    getController()?.setMagnetMode(next);
  };

  const renderToolBtn = (t: DrawingToolDef) => {
    const Icon = t.icon;
    const active = activeTool === t.id;
    const canStar = t.id !== 'pointer';
    const isFav = canStar && favoriteTools.includes(t.id);
    return (
      <div key={t.id} className="group/tool relative flex shrink-0 items-center justify-center">
        <button
          type="button"
          disabled={!ready}
          onClick={() => handleSelectTool(t.id)}
          title={t.label}
          aria-label={t.label}
          data-testid={`draw-tool-${t.id}`}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition disabled:opacity-40 ${
            active
              ? 'bg-sky-500/25 text-sky-300 ring-1 ring-sky-500/60'
              : `hover:bg-slate-800/90 hover:text-slate-100 ${t.accent ?? ''}`
          }`}
        >
          <Icon className="h-3.5 w-3.5" />
        </button>
        {canStar && (
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              toggleFavoriteTool(t.id as Exclude<DrawingToolId, 'pointer'>);
            }}
            title={isFav ? '取消收藏' : '添加到常用收藏条'}
            data-testid={`star-tool-${t.id}`}
            className={`absolute -top-0.5 -right-0.5 flex h-3 w-3 items-center justify-center rounded-full bg-[#111622] transition ${
              isFav ? 'opacity-100 text-amber-400' : 'opacity-0 text-slate-500 hover:text-amber-300 group-hover/tool:opacity-100'
            }`}
          >
            <Star className={`h-2 w-2 ${isFav ? 'fill-amber-400' : ''}`} />
          </button>
        )}
      </div>
    );
  };

  const renderGroup = (
    key: GroupKey,
    items: DrawingToolDef[],
    groupLabel: string,
    activeClass: string,
    idleClass: string,
  ) => {
    const curId = lastToolByGroup[key];
    const cur = items.find((t) => t.id === curId) ?? items[0]!;
    const Icon = cur.icon;
    const groupActive = items.some((t) => t.id === activeTool);
    return (
      <div className="relative shrink-0" key={key}>
        <button
          type="button"
          disabled={!ready}
          onClick={() => handleSelectTool(cur.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            openGroupMenu(key, e.currentTarget);
          }}
          title={`${cur.label}（点右下角展开${groupLabel}菜单）`}
          aria-label={groupLabel}
          data-testid={`draw-tool-${cur.id}`}
          data-group-btn={key}
          className={`flex h-7 w-7 items-center justify-center rounded-md transition disabled:opacity-40 ${
            groupActive ? activeClass : idleClass
          }`}
        >
          <Icon className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={!ready}
          onClick={(e) => {
            e.stopPropagation();
            openGroupMenu(key, e.currentTarget.parentElement ?? e.currentTarget);
          }}
          title={`展开${groupLabel}菜单`}
          aria-label={`展开${groupLabel}菜单`}
          data-testid={`draw-group-${key}-toggle`}
          className="absolute right-0 bottom-0 flex h-2.5 w-2.5 items-center justify-center rounded-br text-[7px] text-slate-400 hover:bg-slate-700 hover:text-white"
        >
          ▸
        </button>
      </div>
    );
  };

  const openItems =
    openMenu?.key === 'fib'
      ? FIB_GROUP
      : openMenu?.key === 'harmonic'
        ? HARMONIC_GROUP
        : openMenu?.key === 'volume'
          ? VOLUME_GROUP
          : openMenu?.key === 'annot'
            ? ANNOT_GROUP
            : null;

  const isSelectedLocked = Boolean(selectedOverlay?.locked);

  return (
    <>
      <div
        ref={toolbarRef}
        data-testid="drawing-toolbar"
        className="relative z-30 flex w-10 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-slate-800/90 bg-[#111622] py-1.5 text-slate-400 [scrollbar-width:none]"
      >
        {BASIC_TOOLS.map(renderToolBtn)}

        <div className="my-0.5 h-px w-6 shrink-0 bg-slate-800" />

        {renderGroup(
          'fib',
          FIB_GROUP,
          '斐波那契工具组',
          'bg-sky-500/25 text-sky-300 ring-1 ring-sky-500/60',
          'hover:bg-slate-800/90 hover:text-slate-100',
        )}
        {renderGroup(
          'harmonic',
          HARMONIC_GROUP,
          '谐波形态工具组',
          'bg-violet-500/25 text-violet-300 ring-1 ring-violet-500/60',
          'text-violet-300/80 hover:bg-slate-800/90 hover:text-violet-200',
        )}
        {renderGroup(
          'volume',
          VOLUME_GROUP,
          '量价工具组',
          'bg-amber-500/25 text-amber-300 ring-1 ring-amber-500/60',
          'text-amber-300/80 hover:bg-slate-800/90 hover:text-amber-200',
        )}
        {renderGroup(
          'annot',
          ANNOT_GROUP,
          '标注/推演工具组',
          'bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-500/60',
          'text-slate-300 hover:bg-slate-800/90 hover:text-white',
        )}

        <div className="my-0.5 h-px w-6 shrink-0 bg-slate-800" />

        {TRADE_TOOLS.map(renderToolBtn)}

        <div className="my-0.5 h-px w-6 shrink-0 bg-slate-800" />

        {/* Stay in Drawing Mode toggle */}
        <button
          type="button"
          disabled={!ready}
          onClick={() => setStayInDrawingMode(!stayInDrawingMode)}
          title={stayInDrawingMode ? '连续绘图模式：已开启（点击关闭）' : '连续绘图模式：关闭（画完自动保持当前工具）'}
          aria-label="连续绘图模式"
          data-testid="draw-tool-stay"
          data-active={stayInDrawingMode ? 'true' : 'false'}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition disabled:opacity-40 ${
            stayInDrawingMode
              ? 'bg-sky-500/25 text-sky-300 ring-1 ring-sky-500/60'
              : 'hover:bg-slate-800/90 hover:text-slate-100'
          }`}
        >
          <Repeat2 className="h-3.5 w-3.5" />
        </button>

        {/* 3-state OHLC Magnet snap toggle: off -> weak -> strong */}
        <button
          type="button"
          disabled={!ready}
          onClick={cycleMagnet}
          title={MAGNET_TITLE[magnetMode]}
          aria-label="磁吸模式"
          data-testid="draw-tool-magnet"
          data-magnet-mode={magnetMode}
          data-active={magnetMode !== 'off' ? 'true' : 'false'}
          className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition disabled:opacity-40 ${
            magnetMode === 'strong'
              ? 'bg-amber-500 text-slate-950 ring-1 ring-amber-300'
              : magnetMode === 'weak'
                ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/60'
                : 'hover:bg-slate-800/90 hover:text-slate-100'
          }`}
        >
          <Magnet className="h-3.5 w-3.5" />
          {magnetMode !== 'off' && (
            <span className="pointer-events-none absolute -right-0.5 -bottom-0.5 rounded bg-slate-950 px-0.5 text-[7px] font-bold leading-tight text-amber-300">
              {magnetMode === 'strong' ? '强' : '弱'}
            </span>
          )}
        </button>

        {/* Undo / Redo */}
        <button
          type="button"
          disabled={!ready || !canUndo}
          onClick={() => undoDrawings()}
          title="撤销画线操作 (Ctrl+Z)"
          aria-label="撤销"
          data-testid="draw-tool-undo"
          className="flex h-6 w-7 shrink-0 items-center justify-center rounded-md transition hover:bg-slate-800 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={!ready || !canRedo}
          onClick={() => redoDrawings()}
          title="重做画线操作 (Ctrl+Y / Ctrl+Shift+Z)"
          aria-label="重做"
          data-testid="draw-tool-redo"
          className="flex h-6 w-7 shrink-0 items-center justify-center rounded-md transition hover:bg-slate-800 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <Redo2 className="h-3.5 w-3.5" />
        </button>

        {/* Object Tree drawer toggle */}
        <button
          type="button"
          disabled={!ready}
          onClick={toggleObjectTree}
          title="打开 / 关闭对象树管理面板"
          aria-label="对象树"
          data-testid="draw-tool-object-tree"
          data-active={objectTreeOpen ? 'true' : 'false'}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition disabled:opacity-40 ${
            objectTreeOpen
              ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-500/60'
              : 'hover:bg-slate-800/90 hover:text-slate-100'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
        </button>

        {/* Delete selected */}
        <button
          type="button"
          disabled={!ready || !selectedId || isSelectedLocked}
          onClick={() => getController()?.deleteSelectedUserOverlay()}
          title={isSelectedLocked ? '画线已锁定，请先解锁后再删除' : '删除选中的画线 (Delete)'}
          aria-label="删除选中画线"
          data-testid="draw-tool-delete"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition hover:bg-rose-500/20 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>

        {/* Clear all user drawings */}
        <button
          type="button"
          disabled={!ready || userOverlayCount === 0}
          onClick={() => {
            getController()?.clearUserDrawings();
            setActiveTool('pointer');
          }}
          title="清空当前标的所有手绘线（不影响 AI 画线）"
          aria-label="清空手绘线"
          data-testid="clear-user-drawings"
          className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition hover:bg-amber-500/20 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <Eraser className="h-3.5 w-3.5" />
          {userOverlayCount > 0 && (
            <span
              data-testid="user-overlay-count"
              className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-sky-500 px-0.5 text-[8px] font-bold text-slate-950"
            >
              {userOverlayCount}
            </span>
          )}
        </button>
      </div>

      {/* Fixed-position flyout menu so vertical scroll on toolbar never clips it */}
      {openMenu && openItems && (
        <div
          data-testid={`draw-group-${openMenu.key}-menu`}
          style={{ top: openMenu.top, left: openMenu.left }}
          className="fixed z-50 w-48 rounded-md border border-slate-700 bg-[#121826] p-1 shadow-2xl"
        >
          {openItems.map((item) => {
            const ItemIcon = item.icon;
            const isCur = item.id === lastToolByGroup[openMenu.key];
            const isFav = favoriteTools.includes(item.id);
            return (
              <div key={item.id} className="flex items-center gap-0.5 rounded hover:bg-slate-800">
                <button
                  type="button"
                  data-testid={`draw-menu-${item.id}`}
                  onClick={() => handleSelectTool(item.id)}
                  className={`flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1.5 text-left text-[11px] transition ${
                    isCur ? 'bg-sky-500/20 text-sky-200' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <ItemIcon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{item.shortLabel ?? item.label}</span>
                  {item.shortcut && (
                    <span className="ml-auto shrink-0 font-mono text-[9px] text-slate-500">
                      {item.shortcut}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (item.id !== 'pointer') {
                      toggleFavoriteTool(item.id as Exclude<DrawingToolId, 'pointer'>);
                    }
                  }}
                  title={isFav ? '取消收藏' : '添加到常用收藏条'}
                  data-testid={`star-menu-${item.id}`}
                  className={`mr-1 shrink-0 rounded p-1 transition ${
                    isFav ? 'text-amber-400' : 'text-slate-500 hover:text-amber-300'
                  }`}
                >
                  <Star className={`h-3 w-3 ${isFav ? 'fill-amber-400' : ''}`} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
