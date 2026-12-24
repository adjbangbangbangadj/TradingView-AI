'use client';

import { useMemo, useState } from 'react';
import {
  BellRing,
  Check,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Pencil,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import { drawingHistory } from '@/lib/chart/drawingHistory';
import {
  drawingKindLabel,
  drawingStorageKey,
  loadUserDrawings,
  patchUserDrawingById,
  removeUserDrawingById,
  type PersistedUserDrawing,
} from '@/lib/chart/userDrawings';
import { describeVisibility, isDrawingVisibleOnTimeframe } from '@/lib/chart/visibility';
import { useChartStore } from '@/lib/store/chartStore';
import { useMarketStore } from '@/lib/store/marketStore';

export function ObjectTreePanel({
  onJumpToDrawing,
}: {
  onJumpToDrawing: (drawing: PersistedUserDrawing) => void;
}) {
  const open = useChartStore((s) => s.objectTreeOpen);
  const setOpen = useChartStore((s) => s.setObjectTreeOpen);
  const selectedId = useChartStore((s) => s.selectedUserOverlayId);
  const drawingsVersion = useChartStore((s) => s.drawingsVersion);
  const aiCount = useChartStore((s) => s.aiOverlayCount);
  const market = useMarketStore((s) => s.market);
  const symbol = useMarketStore((s) => s.symbol);
  const timeframe = useMarketStore((s) => s.timeframe);
  const { getController } = useChartController();

  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const userDrawings = useMemo(() => {
    void drawingsVersion;
    return loadUserDrawings(market, symbol);
  }, [market, symbol, drawingsVersion]);

  const aiOverlays = useMemo(() => {
    void drawingsVersion;
    void aiCount;
    return (getController()?.listOverlays() ?? []).filter((o) => o.source === 'ai');
  }, [getController, drawingsVersion, aiCount]);

  if (!open) return null;

  const toggleCheck = (id: string, locked: boolean) => {
    if (locked) return;
    setCheckedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const commitRename = (id: string) => {
    const ctl = getController();
    const ok = ctl ? ctl.setOverlayName(id, draftName) : false;
    if (!ok) {
      const key = drawingStorageKey(market, symbol);
      drawingHistory.pushSnapshot(key, loadUserDrawings(market, symbol));
      patchUserDrawingById(market, symbol, id, {
        configPatch: { name: draftName.trim() || undefined },
      });
      const h = drawingHistory.getState(key);
      useChartStore.getState().setHistoryState(h.canUndo, h.canRedo);
      useChartStore.getState().bumpDrawingsVersion();
    }
    setEditingId(null);
  };

  const toggleHidden = (d: PersistedUserDrawing) => {
    const nextHidden = !Boolean(d.config?.hidden);
    const ok = getController()?.setOverlayHidden(d.id, nextHidden);
    if (!ok) {
      const key = drawingStorageKey(market, symbol);
      drawingHistory.pushSnapshot(key, loadUserDrawings(market, symbol));
      patchUserDrawingById(market, symbol, d.id, { configPatch: { hidden: nextHidden } });
      const h = drawingHistory.getState(key);
      useChartStore.getState().setHistoryState(h.canUndo, h.canRedo);
      useChartStore.getState().bumpDrawingsVersion();
    }
  };

  const toggleLocked = (d: PersistedUserDrawing) => {
    const nextLocked = !Boolean(d.config?.locked);
    const ok = getController()?.setOverlayLocked(d.id, nextLocked);
    if (!ok) {
      const key = drawingStorageKey(market, symbol);
      drawingHistory.pushSnapshot(key, loadUserDrawings(market, symbol));
      patchUserDrawingById(market, symbol, d.id, { configPatch: { locked: nextLocked } });
      const h = drawingHistory.getState(key);
      useChartStore.getState().setHistoryState(h.canUndo, h.canRedo);
      useChartStore.getState().bumpDrawingsVersion();
    }
  };

  const deleteSingle = (d: PersistedUserDrawing) => {
    if (d.config?.locked) return;
    const ctl = getController();
    if (ctl) {
      ctl.deleteUserOverlayById(d.id);
    } else {
      const key = drawingStorageKey(market, symbol);
      drawingHistory.pushSnapshot(key, loadUserDrawings(market, symbol));
      removeUserDrawingById(market, symbol, d.id);
      const h = drawingHistory.getState(key);
      useChartStore.getState().setHistoryState(h.canUndo, h.canRedo);
      useChartStore.getState().bumpDrawingsVersion();
    }
  };

  const handleBatchDelete = () => {
    const ctl = getController();
    if (!ctl || checkedIds.length === 0) return;
    const lockedSet = new Set(userDrawings.filter((d) => d.config?.locked).map((d) => d.id));
    const safeIds = checkedIds.filter((id) => !lockedSet.has(id));
    if (safeIds.length === 0) return;
    ctl.deleteUserOverlaysByIds(safeIds);
    setCheckedIds([]);
  };

  const validChecked = checkedIds.filter((id) => userDrawings.some((d) => d.id === id && !d.config?.locked));

  return (
    <aside
      data-testid="object-tree-panel"
      className="pointer-events-auto absolute top-0 right-0 bottom-0 z-30 flex w-64 flex-col border-l border-slate-700/90 bg-[#111622]/96 text-xs text-slate-200 shadow-2xl backdrop-blur"
    >
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-slate-800 px-2.5">
        <div className="flex items-center gap-1.5 font-semibold text-slate-100">
          <Layers className="h-3.5 w-3.5 text-sky-400" />
          <span>对象树</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-400">
            {userDrawings.length + aiOverlays.length}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="关闭对象树"
          data-testid="object-tree-close"
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-2">
        {/* User Drawings */}
        <section>
          <div className="mb-1.5 flex items-center justify-between px-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            <span>我的画线 ({userDrawings.length})</span>
            {validChecked.length > 0 && (
              <button
                type="button"
                data-testid="object-tree-batch-delete"
                onClick={handleBatchDelete}
                className="flex items-center gap-0.5 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/35"
              >
                <Trash2 className="h-2.5 w-2.5" />
                删除({validChecked.length})
              </button>
            )}
          </div>

          {userDrawings.length === 0 ? (
            <div className="rounded border border-dashed border-slate-800 py-4 text-center text-[11px] text-slate-500">
              当前标的暂无手绘线
            </div>
          ) : (
            <div className="space-y-1">
              {userDrawings.map((d) => {
                const cfg = d.config;
                const locked = Boolean(cfg?.locked);
                const hidden = Boolean(cfg?.hidden);
                const visibleOnTf = isDrawingVisibleOnTimeframe(cfg?.visibility, timeframe);
                const alertOn = Boolean(cfg?.alert?.enabled);
                const displayName =
                  (cfg?.name ?? '').trim() ||
                  (cfg?.text ?? '').trim() ||
                  drawingKindLabel(d.name, cfg?.side);
                const isSelected = selectedId === d.id;
                const isChecked = validChecked.includes(d.id);

                return (
                  <div
                    key={d.id}
                    data-testid={`object-tree-row-${d.id}`}
                    className={`group flex items-center gap-1 rounded border px-1.5 py-1.5 transition ${
                      isSelected
                        ? 'border-sky-500/60 bg-sky-500/15'
                        : 'border-slate-800/80 bg-slate-900/50 hover:border-slate-700'
                    } ${hidden || !visibleOnTf ? 'opacity-70' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      disabled={locked}
                      onChange={() => toggleCheck(d.id, locked)}
                      title={locked ? '锁定项不可批量删除' : '选择以便批量删除'}
                      className="h-3 w-3 shrink-0 accent-sky-500 disabled:opacity-30"
                    />

                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: cfg?.color ?? '#38bdf8' }}
                    />

                    <div className="min-w-0 flex-1">
                      {editingId === d.id ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            autoFocus
                            value={draftName}
                            data-testid="object-tree-rename-input"
                            onChange={(e) => setDraftName(e.target.value)}
                            onBlur={() => commitRename(d.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename(d.id);
                              else if (e.key === 'Escape') setEditingId(null);
                            }}
                            className="w-full rounded border border-sky-500 bg-slate-950 px-1 py-0.5 text-[11px] text-slate-100 focus:outline-none"
                          />
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => commitRename(d.id)}
                            className="text-emerald-400"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onJumpToDrawing(d)}
                          className="block w-full truncate text-left text-[11px] font-medium text-slate-100 hover:text-sky-300"
                          title={visibleOnTf ? displayName : `${displayName}（点击跳转可见周期）`}
                        >
                          {displayName}
                        </button>
                      )}
                      <div className="flex items-center gap-1 text-[9px] text-slate-500">
                        {!visibleOnTf && (
                          <span className="rounded bg-amber-500/15 px-1 text-amber-300">
                            {describeVisibility(cfg?.visibility)}
                          </span>
                        )}
                        {visibleOnTf && cfg?.visibility && cfg.visibility.mode !== 'all' && (
                          <span className="rounded bg-slate-800 px-1 text-slate-400">
                            {describeVisibility(cfg.visibility)}
                          </span>
                        )}
                        {alertOn && (
                          <span className="flex items-center gap-0.5 text-amber-400">
                            <BellRing className="h-2.5 w-2.5" />
                            预警
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(d.id);
                          setDraftName((cfg?.name ?? '').trim() || drawingKindLabel(d.name, cfg?.side));
                        }}
                        title="重命名备注"
                        data-testid={`object-tree-rename-${d.id}`}
                        className="rounded p-0.5 text-slate-500 hover:bg-slate-800 hover:text-slate-100"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleHidden(d)}
                        title={hidden ? '显示画线' : '隐藏画线'}
                        data-testid={`object-tree-eye-${d.id}`}
                        className={`rounded p-0.5 hover:bg-slate-800 ${
                          hidden ? 'text-slate-600' : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        {hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleLocked(d)}
                        title={locked ? '解锁画线' : '锁定画线'}
                        data-testid={`object-tree-lock-${d.id}`}
                        className={`rounded p-0.5 hover:bg-slate-800 ${
                          locked ? 'text-amber-300' : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        {locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                      </button>
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => deleteSingle(d)}
                        title={locked ? '已锁定，请先解锁后再删除' : '删除画线'}
                        data-testid={`object-tree-del-${d.id}`}
                        className="rounded p-0.5 text-slate-500 hover:bg-rose-500/20 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-25"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* AI Drawings */}
        <section>
          <div className="mb-1.5 flex items-center justify-between px-1 text-[10px] font-semibold uppercase tracking-wide text-amber-400/90">
            <span>AI 画线 ({aiOverlays.length})</span>
            {aiOverlays.length > 0 && (
              <button
                type="button"
                onClick={() => getController()?.clearAiDrawings()}
                className="text-[10px] font-normal text-slate-400 hover:text-amber-200"
              >
                清空
              </button>
            )}
          </div>
          {aiOverlays.length === 0 ? (
            <div className="rounded border border-dashed border-slate-800 py-3 text-center text-[11px] text-slate-500">
              当前周期暂无 AI 画线
            </div>
          ) : (
            <div className="space-y-1">
              {aiOverlays.map((o) => (
                <div
                  key={o.id}
                  className="flex items-center justify-between gap-1 rounded border border-amber-500/20 bg-amber-950/15 px-2 py-1.5 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => getController()?.selectOverlayById(o.id)}
                    className="min-w-0 flex-1 truncate text-left text-amber-100 hover:text-amber-300"
                  >
                    {o.label || o.kind}
                  </button>
                  <button
                    type="button"
                    onClick={() => getController()?.removeAiOverlayById(o.id)}
                    title="移除该 AI 画线"
                    className="rounded p-0.5 text-slate-500 hover:bg-rose-500/20 hover:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
