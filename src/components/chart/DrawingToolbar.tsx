'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlignJustify,
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  Eraser,
  GitBranch,
  Magnet,
  Minus,
  MousePointer2,
  MoveUpRight,
  Ruler,
  SlidersHorizontal,
  Slash,
  Square,
  Trash2,
  Triangle,
  Waypoints,
} from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import type { DrawingToolId } from '@/lib/chart/constants';
import type { MagnetMode } from '@/lib/chart/fibonacciMath';
import { useChartStore } from '@/lib/store/chartStore';

interface ToolDef {
  id: DrawingToolId;
  label: string;
  shortLabel?: string;
  icon: typeof MousePointer2;
  accent?: string;
}

const BASIC_TOOLS: ToolDef[] = [
  { id: 'pointer', label: '选择 / 指针 (Esc)', icon: MousePointer2 },
  { id: 'hline', label: '水平线 (点击 1 次)', icon: Minus },
  { id: 'segment', label: '趋势线段 (点击 2 次)', icon: Slash },
  { id: 'ray', label: '趋势射线 (点击 2 次)', icon: MoveUpRight },
  { id: 'rect', label: '价格区间矩形 (点击 2 次)', icon: Square },
];

const FIB_GROUP: ToolDef[] = [
  { id: 'fib', label: '增强斐波那契回撤 (2 点)', shortLabel: '回撤', icon: AlignJustify },
  { id: 'fibExt', label: '三点趋势斐波那契扩展 (3 点)', shortLabel: '趋势扩展', icon: GitBranch },
  { id: 'fibChannel', label: '斐波那契平行通道 (3 点)', shortLabel: '通道', icon: SlidersHorizontal },
  { id: 'fibTimeZone', label: '斐波那契时间周期 (2 点·未来投影)', shortLabel: '时间周期', icon: Clock },
];

const HARMONIC_GROUP: ToolDef[] = [
  { id: 'harmonicABCD', label: '谐波 ABCD 形态 (4 点)', shortLabel: 'ABCD 形态', icon: Triangle },
  { id: 'harmonicXABCD', label: '谐波 XABCD 形态 (5 点·自动识别)', shortLabel: 'XABCD 形态', icon: Waypoints },
];

const TRADE_TOOLS: ToolDef[] = [
  { id: 'longPos', label: '多头盈亏比推演箱 (Entry → TP → SL)', icon: ArrowUpRight, accent: 'text-emerald-400' },
  { id: 'shortPos', label: '空头盈亏比推演箱 (Entry → TP → SL)', icon: ArrowDownRight, accent: 'text-rose-400' },
  { id: 'measure', label: '价格与时间测量尺 (点击 2 次)', icon: Ruler },
];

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

export function DrawingToolbar() {
  const activeTool = useChartStore((s) => s.activeDrawingTool);
  const magnetMode = useChartStore((s) => s.magnetMode);
  const selectedId = useChartStore((s) => s.selectedUserOverlayId);
  const userOverlayCount = useChartStore((s) => s.userOverlayCount);
  const ready = useChartStore((s) => s.ready);
  const setActiveTool = useChartStore((s) => s.setActiveDrawingTool);
  const setMagnetMode = useChartStore((s) => s.setMagnetMode);

  const [lastFibTool, setLastFibTool] = useState<DrawingToolId>('fib');
  const [lastHarmonicTool, setLastHarmonicTool] = useState<DrawingToolId>('harmonicXABCD');
  const [openMenu, setOpenMenu] = useState<'fib' | 'harmonic' | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);

  const { getController } = useChartController();

  useEffect(() => {
    if (!openMenu) return;
    const onDocClick = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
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
    if (FIB_GROUP.some((t) => t.id === tool)) setLastFibTool(tool);
    if (HARMONIC_GROUP.some((t) => t.id === tool)) setLastHarmonicTool(tool);
    setActiveTool(tool);
    ctl.startUserDrawing(tool);
  };

  const cycleMagnet = () => {
    const next = NEXT_MAGNET[magnetMode];
    setMagnetMode(next);
    getController()?.setMagnetMode(next);
  };

  const renderToolBtn = (t: ToolDef) => {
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
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition disabled:opacity-40 ${
          active
            ? 'bg-sky-500/25 text-sky-300 ring-1 ring-sky-500/60'
            : `hover:bg-slate-800/90 hover:text-slate-100 ${t.accent ?? ''}`
        }`}
      >
        <Icon className="h-3.5 w-3.5" />
      </button>
    );
  };

  const currentFibDef = FIB_GROUP.find((t) => t.id === lastFibTool) ?? FIB_GROUP[0]!;
  const FibIcon = currentFibDef.icon;
  const fibGroupActive = FIB_GROUP.some((t) => t.id === activeTool);

  const currentHarmonicDef = HARMONIC_GROUP.find((t) => t.id === lastHarmonicTool) ?? HARMONIC_GROUP[1]!;
  const HarmonicIcon = currentHarmonicDef.icon;
  const harmonicGroupActive = HARMONIC_GROUP.some((t) => t.id === activeTool);

  return (
    <div
      ref={toolbarRef}
      data-testid="drawing-toolbar"
      className="relative z-30 flex w-10 shrink-0 flex-col items-center gap-0.5 border-r border-slate-800/90 bg-[#111622] py-1.5 text-slate-400"
    >
      {BASIC_TOOLS.map(renderToolBtn)}

      <div className="my-1 h-px w-6 shrink-0 bg-slate-800" />

      {/* Fib Flyout Group */}
      <div className="relative">
        <button
          type="button"
          disabled={!ready}
          onClick={() => handleSelectTool(currentFibDef.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            setOpenMenu((m) => (m === 'fib' ? null : 'fib'));
          }}
          title={`${currentFibDef.label}（点右下角展开更多斐波那契工具）`}
          aria-label="斐波那契工具组"
          data-testid={`draw-tool-${currentFibDef.id}`}
          data-group-btn="fib"
          className={`flex h-7 w-7 items-center justify-center rounded-md transition disabled:opacity-40 ${
            fibGroupActive
              ? 'bg-sky-500/25 text-sky-300 ring-1 ring-sky-500/60'
              : 'hover:bg-slate-800/90 hover:text-slate-100'
          }`}
        >
          <FibIcon className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={!ready}
          onClick={(e) => {
            e.stopPropagation();
            setOpenMenu((m) => (m === 'fib' ? null : 'fib'));
          }}
          title="展开斐波那契工具菜单"
          aria-label="展开斐波那契工具菜单"
          data-testid="draw-group-fib-toggle"
          className="absolute right-0 bottom-0 flex h-2.5 w-2.5 items-center justify-center rounded-br text-[7px] text-slate-400 hover:bg-slate-700 hover:text-white"
        >
          ▸
        </button>

        {openMenu === 'fib' && (
          <div
            data-testid="draw-group-fib-menu"
            className="absolute top-0 left-9 z-40 w-44 rounded-md border border-slate-700 bg-[#121826] p-1 shadow-2xl"
          >
            {FIB_GROUP.map((item) => {
              const Icon = item.icon;
              const isCur = item.id === currentFibDef.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`draw-menu-${item.id}`}
                  onClick={() => handleSelectTool(item.id)}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[11px] transition ${
                    isCur
                      ? 'bg-sky-500/20 text-sky-200'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{item.shortLabel ?? item.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Harmonic Flyout Group */}
      <div className="relative">
        <button
          type="button"
          disabled={!ready}
          onClick={() => handleSelectTool(currentHarmonicDef.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            setOpenMenu((m) => (m === 'harmonic' ? null : 'harmonic'));
          }}
          title={`${currentHarmonicDef.label}（点右下角展开谐波形态菜单）`}
          aria-label="谐波形态工具组"
          data-testid={`draw-tool-${currentHarmonicDef.id}`}
          data-group-btn="harmonic"
          className={`flex h-7 w-7 items-center justify-center rounded-md transition disabled:opacity-40 ${
            harmonicGroupActive
              ? 'bg-violet-500/25 text-violet-300 ring-1 ring-violet-500/60'
              : 'text-violet-300/80 hover:bg-slate-800/90 hover:text-violet-200'
          }`}
        >
          <HarmonicIcon className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={!ready}
          onClick={(e) => {
            e.stopPropagation();
            setOpenMenu((m) => (m === 'harmonic' ? null : 'harmonic'));
          }}
          title="展开谐波形态菜单"
          aria-label="展开谐波形态菜单"
          data-testid="draw-group-harmonic-toggle"
          className="absolute right-0 bottom-0 flex h-2.5 w-2.5 items-center justify-center rounded-br text-[7px] text-slate-400 hover:bg-slate-700 hover:text-white"
        >
          ▸
        </button>

        {openMenu === 'harmonic' && (
          <div
            data-testid="draw-group-harmonic-menu"
            className="absolute top-0 left-9 z-40 w-44 rounded-md border border-slate-700 bg-[#121826] p-1 shadow-2xl"
          >
            {HARMONIC_GROUP.map((item) => {
              const Icon = item.icon;
              const isCur = item.id === currentHarmonicDef.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`draw-menu-${item.id}`}
                  onClick={() => handleSelectTool(item.id)}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[11px] transition ${
                    isCur
                      ? 'bg-violet-500/20 text-violet-200'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{item.shortLabel ?? item.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {TRADE_TOOLS.map(renderToolBtn)}

      <div className="my-1 h-px w-6 shrink-0 bg-slate-800" />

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
        className={`relative flex h-7 w-7 items-center justify-center rounded-md transition disabled:opacity-40 ${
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

      {/* Delete selected */}
      <button
        type="button"
        disabled={!ready || !selectedId}
        onClick={() => getController()?.deleteSelectedUserOverlay()}
        title="删除选中的画线 (Delete)"
        aria-label="删除选中画线"
        data-testid="draw-tool-delete"
        className="flex h-7 w-7 items-center justify-center rounded-md transition hover:bg-rose-500/20 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-30"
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
        className="relative flex h-7 w-7 items-center justify-center rounded-md transition hover:bg-amber-500/20 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-30"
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
  );
}
