'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Activity, ChartCandlestick, Check, ChevronDown, Code2, Layers, List, Pencil,
  Plus, Search, SlidersHorizontal, Star, X,
} from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import { StudySettings } from './StudyTools';
import { useChartStore } from '@/lib/store/chartStore';
import { useCustomIndicatorStore } from '@/lib/store/customIndicatorStore';
import { useStudyStore } from '@/lib/store/studyStore';
import {
  indicators, favoritesKey, matchesIndicator, readFavorites, filterIndicators, toggleSaved,
  type IndicatorFilter, type MenuItem,
} from '@/lib/chart/indicatorMenu';

const categories = [
  ['all', '全部指标', List], ['favorites', '收藏', Star], ['active', '已启用', Check],
  ['main', '主图', Activity], ['pane', '副图', ChartCandlestick],
  ['drawing', '绘图工具', Pencil], ['custom', '自定义', Code2],
] as const;
const groups = { main: '主图', pane: '副图', drawing: '绘图', custom: '自定义' };

function customItem(record: object, index: number): MenuItem {
  const name = 'name' in record && typeof record.name === 'string' ? record.name
    : 'displayName' in record && typeof record.displayName === 'string' ? record.displayName
    : '自定义指标 ' + (index + 1);
  const key = 'id' in record && record.id != null ? String(record.id) : name;
  return { id: 'custom:' + key, title: name, group: 'custom', keywords: '自定义 AI ' + name };
}

export function IndicatorMenu({ onCustom, defaults }: {
  onCustom: () => void;
  defaults: readonly { name: string; params?: number[] }[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const expandedRow = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<IndicatorFilter>('all');
  const [query, setQuery] = useState('');
  const [favorites, setFavorites] = useState<string[]>([]);
  const [expanded, setExpanded] = useState('');
  const [open, setOpen] = useState(false);
  const [temporary, setTemporary] = useState(false);
  const { getController } = useChartController();
  const active = useChartStore(s => s.activeIndicators);
  const chartReady = useChartStore(s => s.ready);
  const custom = useCustomIndicatorStore(s => s.indicators);
  const studies = useStudyStore();

  useEffect(() => {
    function sync() {
      try { setFavorites(readFavorites(window.localStorage.getItem(favoritesKey))); }
      catch { setTemporary(true); }
    }
    function changed(e: StorageEvent) { if (e.key === favoritesKey || !e.key) sync(); }
    sync();
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);

  useEffect(() => {
    if (expanded) expandedRow.current?.scrollIntoView({ block: 'nearest' });
  }, [expanded]);

  const items = [...indicators, ...custom.map(customItem)];
  const saved = new Set(favorites);
  const enabled = new Set<string>(active);
  if (studies.fvg) enabled.add('FVG');
  if (studies.vwap) enabled.add('VWAP');
  if (studies.drawing) enabled.add('TP');
  custom.forEach((item, i) => { if (item.enabled) enabled.add(items[indicators.length + i]!.id); });
  const count = items.filter(item => enabled.has(item.id)).length;
  const favoriteCount = items.filter(item => saved.has(item.id)).length;
  const matches = filterIndicators(items, filter, query, saved, enabled);
  const manage = matchesIndicator({ id: 'custom', title: '自定义指标', group: 'custom', keywords: 'AI 脚本 管理' }, query)
    && Boolean(query.trim()) && (filter === 'all' || filter === 'custom');

  function toggleFavorite(id: string) {
    const next = toggleSaved(favorites, id);
    setFavorites(next);
    try { localStorage.setItem(favoritesKey, JSON.stringify(next)); }
    catch { setTemporary(true); }
  }
  function switchFilter(next: IndicatorFilter) {
    setFilter(next);
    setExpanded('');
    setQuery('');
    results.current?.scrollTo(0, 0);
  }
  function show() {
    switchFilter('all');
    dialog.current?.showModal();
    setOpen(true);
    search.current?.focus();
  }
  function manageCustom() {
    dialog.current?.close();
    onCustom();
  }
  function toggle(item: MenuItem) {
    if (item.standard) {
      const ctl = getController();
      if (!ctl) return;
      const { name } = item.standard;
      const params = defaults.find(config => config.name === name)?.params;
      if (ctl.hasIndicator(name)) ctl.removeIndicator(name);
      else ctl.addIndicator({ name, params: params ? [...params] : undefined });
    } else if (item.id === 'FVG') {
      useStudyStore.setState({ fvg: !studies.fvg });
    } else if (item.id === 'VWAP') {
      useStudyStore.setState({ vwap: !studies.vwap });
    } else if (item.id === 'TP') {
      dialog.current?.close();
      if (studies.drawing) studies.cancel?.();
      else studies.draw?.();
    } else {
      useCustomIndicatorStore.setState(s => ({
        indicators: s.indicators.map((value, i) => customItem(value, i).id === item.id
          ? { ...value, enabled: !value.enabled } : value),
      }));
    }
  }
  const ready = (item: MenuItem) => (item.standard || item.group === 'custom') ? chartReady : studies.ready;

  return (
    <>
      <button type="button" data-testid="indicator-menu" onClick={show} aria-label="指标"
        aria-haspopup="dialog" aria-expanded={open}
        className="flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold text-slate-100 transition hover:bg-slate-800 aria-expanded:bg-blue-500/15">
        <Layers size={16} className="text-blue-300" />指标
        {count > 0 && <span title={'已启用 ' + count + ' 项'} className="rounded bg-blue-400/15 px-1.5 py-0.5 text-[10px] text-blue-300">{count}</span>}
        <ChevronDown size={13} className="text-slate-400" />
      </button>
      {studies.drawing && <div role="status" className="fixed top-24 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-md border border-blue-400/40 bg-slate-900 px-3 py-1.5 text-xs text-blue-200 shadow-xl">
        先点入场价，再点止损价
        <button type="button" onClick={() => studies.cancel?.()} className="text-slate-300 hover:text-white">取消 · Esc</button>
      </div>}
      <dialog ref={dialog} aria-label="指标" onClose={() => setOpen(false)}
        onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}
        className="fixed inset-0 m-auto w-[720px] max-w-[96vw] overflow-hidden rounded-xl border border-slate-700 bg-[#131925] p-0 text-slate-100 shadow-2xl backdrop:bg-black/55">
        <div className="flex h-[556px] max-h-[88dvh] flex-col text-sm">
          <div className="flex items-center justify-between px-5 pt-4 pb-3">
            <h2 className="text-lg font-semibold">指标</h2>
            <button type="button" aria-label="关闭指标菜单" className="rounded p-1.5 text-slate-400 hover:bg-slate-700 hover:text-white"
              onClick={() => dialog.current?.close()}><X size={18} /></button>
          </div>
          <div className="mx-5 mb-4 flex h-10 shrink-0 items-center gap-2.5 rounded-md border border-slate-700 bg-[#0d121c] px-3 focus-within:border-blue-500">
            <Search size={16} className="text-slate-400" />
            <input ref={search} type="text" aria-label="搜索指标" placeholder="搜索指标名称、缩写或关键词" autoComplete="off"
              value={query} onChange={e => { setQuery(e.target.value); setExpanded(''); results.current?.scrollTo(0, 0); }}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter') {
                  const exact = matches.find(i => i.id.toLowerCase() === query.trim().toLowerCase());
                  const target = exact ?? (matches.length === 1 ? matches[0] : undefined);
                  if (target && ready(target)) toggle(target);
                }
              }}
              className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-slate-500" />
            {query && <button type="button" aria-label="清除搜索" onClick={() => { setQuery(''); search.current?.focus(); }}><X size={15} /></button>}
          </div>
          <div className="flex min-h-0 flex-1 flex-col border-t border-slate-700/80 sm:flex-row">
            <nav aria-label="指标分类" className="flex shrink-0 gap-1 overflow-x-auto bg-[#101620] p-2 sm:w-40 sm:flex-col sm:border-r sm:border-slate-800 sm:py-3">
              {categories.map(([key, label, Icon]) => (
                <button key={key} type="button" aria-pressed={filter === key} aria-label={label} onClick={() => switchFilter(key)}
                  className={'flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2.5 text-left text-xs font-medium ' +
                    (key === filter ? 'bg-blue-500/15 text-blue-300' : 'text-slate-300 hover:bg-slate-800')}>
                  <Icon size={15} className={key === 'favorites' ? 'text-amber-400' : ''} />
                  {label}
                  {(key === 'favorites' || key === 'active') && <span className="ml-auto text-[11px] tabular-nums text-slate-400">{key === 'favorites' ? favoriteCount : count}</span>}
                </button>
              ))}
            </nav>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="flex items-center justify-between px-4 py-2.5 text-[11px] text-slate-400">
                <span>{query ? '搜索结果' : categories.find(c => c[0] === filter)?.[1]} · {matches.length}</span>
                <span>点击星标收藏</span>
              </div>
              <div ref={results} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-2">
                {matches.map(item => {
                  const on = enabled.has(item.id);
                  const favorite = saved.has(item.id);
                  const code = item.group === 'custom' ? '' : item.id;
                  const label = code || item.title;
                  const hasSettings = ['FVG', 'VWAP', 'TP'].includes(item.id);
                  return (
                    <div key={item.id} ref={expanded === item.id ? expandedRow : null} className="border-b border-slate-800/60 last:border-0">
                      <div className="group flex min-h-11 items-center rounded-md pr-2 hover:bg-[#1d2839]">
                        <button type="button" aria-label={(favorite ? '取消收藏 ' : '收藏 ') + label} aria-pressed={favorite}
                          onClick={() => toggleFavorite(item.id)}
                          className="flex h-10 w-9 shrink-0 items-center justify-center text-slate-500 hover:text-amber-300">
                          <Star size={15} className={favorite ? 'fill-amber-400 text-amber-400' : ''} />
                        </button>
                        <button type="button" disabled={!ready(item)} onClick={() => toggle(item)} aria-pressed={on}
                          aria-label={label + (code ? ' ' + item.title : '')}
                          className="flex min-w-0 flex-1 items-center gap-2 py-2.5 text-left text-[13px] disabled:opacity-50">
                          {code && <span className={'w-12 shrink-0 font-semibold ' + (on ? 'text-blue-300' : 'text-slate-100')}>{code}</span>}
                          <span className="truncate">{item.title}</span>
                          <span className="ml-auto hidden text-[11px] text-slate-500 sm:inline">{groups[item.group]}</span>
                          <span className="ml-auto flex w-6 shrink-0 justify-center sm:ml-1">
                            {on ? <Check className="text-blue-400" size={16} /> : <Plus size={15} className="text-slate-500 group-hover:text-slate-200" />}
                          </span>
                        </button>
                        <div className="w-7 shrink-0">
                          {hasSettings && <button type="button" aria-label={label + ' 设置'} aria-expanded={expanded === item.id}
                            onClick={() => setExpanded(expanded === item.id ? '' : item.id)}
                            className="rounded p-1.5 text-slate-400 hover:bg-slate-700 hover:text-white aria-expanded:text-blue-300">
                            <SlidersHorizontal size={14} />
                          </button>}
                        </div>
                      </div>
                      {expanded === item.id && <StudySettings id={item.id} />}
                    </div>
                  );
                })}
                {manage && <button type="button" onClick={manageCustom} className="w-full p-3 text-left text-sm text-blue-300 hover:bg-slate-800">管理自定义指标</button>}
                {!matches.length && !manage && <div className="flex h-full min-h-28 flex-col items-center justify-center gap-3 text-center text-xs text-slate-400">
                  {query ? '没有找到匹配的指标' : filter === 'favorites' ? '点击指标左侧的星标，即可加入收藏' : filter === 'custom' ? '还没有自定义指标' : '当前没有启用的指标'}
                  <button type="button" className="text-blue-300 hover:underline" onClick={() => switchFilter('all')}>查看全部指标</button>
                </div>}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center justify-between border-t border-slate-800 px-4 py-3 text-xs text-slate-400">
            <button type="button" data-testid="open-custom-indicators-btn" onClick={manageCustom} className="flex items-center gap-2 text-blue-300 hover:text-blue-200">
              <Code2 size={15} />自定义指标
            </button>
            <span>{temporary ? '收藏仅在本次会话有效' : '点击指标添加或移除'}</span>
          </div>
        </div>
      </dialog>
    </>
  );
}
