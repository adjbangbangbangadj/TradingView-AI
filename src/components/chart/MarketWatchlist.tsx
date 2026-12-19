'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Bitcoin, ChartCandlestick, ChevronDown, ChevronRight, Coins, Droplet, Landmark, Search, Star, X, ArrowLeftRight } from 'lucide-react';
import { getPrecisionForInstrument } from '@/lib/market/catalog';
import { CATEGORIES, PRESETS, directLookups, instrument, matchesQuery, restoreFavorites, sourceName, type Category, type Instrument } from '@/lib/market/watchlist';
import { useMarketStore } from '@/lib/store/marketStore';
import { useDataSourceStore } from '@/lib/store/dataSourceStore';
import { useWatchlistQuotes } from './useWatchlistQuotes';

const SAVED = 'chart-watchlist-v1';
const filters = ['全部', '自选', ...CATEGORIES] as const;
const styles = {
  '贵金属': [Coins, 'bg-amber-400/10 text-amber-300'],
  '能源': [Droplet, 'bg-sky-400/10 text-sky-300'],
  '外汇': [ArrowLeftRight, 'bg-teal-400/10 text-teal-300'],
  '加密货币': [Bitcoin, 'bg-orange-400/10 text-orange-300'],
  '美股': [Landmark, 'bg-blue-400/10 text-blue-300'],
  'A 股': [Landmark, 'bg-rose-400/10 text-rose-300'],
  '股指期货': [ChartCandlestick, 'bg-violet-400/10 text-violet-300'],
} as const;

function Price({ price, pct, item }: { price: number | null; pct: number | null; item: Instrument }) {
  const digits = getPrecisionForInstrument(item.market, item.symbol).price;
  return (
    <span className="text-right tabular-nums">
      <span className="block text-xs font-medium text-slate-100">{price?.toLocaleString('en-US', {
        minimumFractionDigits: digits, maximumFractionDigits: Math.max(digits, 6),
      }) ?? '—'}</span>
      <span className={pct == null || pct === 0 ? 'text-slate-500' : pct > 0 ? 'text-emerald-400' : 'text-rose-400'}>
        {pct == null ? '—' : (pct > 0 ? '+' : '') + pct.toFixed(2) + '%'}
      </span>
    </span>
  );
}

function CurrentPrice({ item }: { item: Instrument }) {
  const price = useMarketStore(s => s.lastPrice);
  const pct = useMarketStore(s => s.priceChange24hPct);
  return <Price item={item} price={price} pct={pct} />;
}

export function MarketWatchlist({ visible, searchNonce }: { visible: boolean; searchNonce: number }) {
  const market = useMarketStore(s => s.market);
  const symbol = useMarketStore(s => s.symbol);
  const select = useMarketStore(s => s.setMarket);
  const active = useMemo(() => instrument(market, symbol), [market, symbol]);
  const getSource = useDataSourceStore(s => s.getSourceForMarket);
  const [filter, setFilter] = useState<typeof filters[number]>('全部');
  const [query, setQuery] = useState('');
  const [favorites, setFavorites] = useState<Instrument[]>([]);
  const [folded, setFolded] = useState<Category[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const lastSearch = useRef(0);

  useEffect(() => {
    try { setFavorites(restoreFavorites(JSON.parse(localStorage.getItem(SAVED) ?? '[]'))); }
    catch { /* Local storage may be disabled. */ }
  }, []);
  useEffect(() => {
    if (!visible || lastSearch.current === searchNonce) return;
    lastSearch.current = searchNonce;
    setFilter('全部');
    setFolded([]);
    input.current?.focus();
    input.current?.select();
  }, [searchNonce, visible]);

  function toggle(item: Instrument, saved: boolean) {
    const next = saved ? favorites.filter(v => v.key !== item.key) : [...favorites, item];
    setFavorites(next);
    try { localStorage.setItem(SAVED, JSON.stringify(next.map(v => v.key))); } catch { /* Session only. */ }
  }

  const rows = useMemo(() => {
    const catalog = new Map([...PRESETS, ...favorites, active].map(v => [v.key, v]));
    const pool = filter === '自选' ? favorites : [...catalog.values()];
    return pool.filter(item => (filter === '全部' || filter === '自选' || item.category === filter)
      && matchesQuery(item, query));
  }, [query, active, favorites, filter]);
  const preview = useWatchlistQuotes(container, rows, active, visible);
  const groups = filter === '自选' ? [filter] as const : CATEGORIES;
  const searching = Boolean(query.trim());
  const extra = rows.length ? [] : directLookups(query, filter);

  useEffect(() => { container.current?.scrollTo(0, 0); }, [filter, query]);

  function choose(item: Instrument) {
    select(item.market, item.symbol);
    if (searching) {
      setQuery('');
      setFolded([]);
      if (filter !== '自选') setFilter(item.category);
    }
  }

  return (
    <section className={visible ? 'flex min-h-0 flex-1 flex-col' : 'hidden'} aria-label="行情列表">
      <div className="border-b border-slate-800 px-3 pt-3 pb-2.5">
        <div className="flex h-8 items-center gap-2 rounded-md border border-slate-700/80 bg-[#0b1019] px-2.5 text-slate-400 focus-within:border-blue-500">
          <Search size={15} />
          <input ref={input} aria-label="搜索品种" placeholder="搜索名称或输入代码" data-testid="custom-symbol-input"
            className="min-w-0 flex-1 text-xs text-slate-100 outline-none placeholder:text-slate-500" value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') setQuery('');
              if (e.key === 'Enter' && searching) {
                const first = rows.find(v => v.symbol.toLowerCase() === query.trim().toLowerCase()) ?? rows[0] ??
                  extra.find(v => v.market === active.market) ?? (extra.length === 1 ? extra[0] : null);
                if (first) choose(first);
              }
            }} />
          {query && <button aria-label="清除搜索" onClick={() => setQuery('')}><X size={14} /></button>}
        </div>
        <div className="mt-2.5 flex flex-wrap gap-1" aria-label="行情分类">
          {filters.map(f => (
            <button key={f} aria-pressed={filter === f}
              onClick={() => { setFilter(f); setQuery(''); setFolded([]); }}
              className={'flex h-6 items-center gap-1 rounded px-2 text-xs transition-colors ' +
                (filter === f ? 'bg-blue-500/20 font-semibold text-blue-300' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100')}>
              {f === '自选' && <Star size={12} />} {f}
            </button>
          ))}
        </div>
      </div>
      <div className="flex justify-between border-b border-slate-800 px-3 py-1.5 text-[11px] text-slate-500">
        <span>品种 / 代码</span><span className="mr-7" title="当前品种跟随主图，其他可见品种约每 15 秒刷新快照">最新价 / 涨跌幅</span>
      </div>
      <div ref={container} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {groups.map(group => {
          const items = rows.filter(v => group === '自选' || v.category === group);
          if (!items.length) return null;
          const hidden = filter === '全部' && group !== '自选' && !searching && folded.includes(group);
          return (
            <div key={group}>
              {filter === '全部' && group !== '自选' && !searching && (
                <button aria-expanded={!hidden} onClick={() => setFolded(hidden ? folded.filter(g => g !== group) : [...folded, group])}
                  className="flex w-full items-center gap-1 border-b border-slate-800/60 bg-[#151c2a] px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:bg-slate-800">
                  {hidden ? <ChevronRight size={13} /> : <ChevronDown size={13} />} {group}
                  <span className="ml-1 text-slate-500">{items.length}</span>
                </button>
              )}
              {items.map(item => {
                const current = active.key === item.key;
                const saved = favorites.some(v => v.key === item.key);
                const source = sourceName(getSource(item.market).provider, item.symbol);
                const [Icon, tone] = styles[item.category];
                const quote = preview(item.key);
                return (
                  <div key={item.key} data-instrument={item.key}
                    className={'flex items-center border-b border-l-2 border-b-slate-800/60 ' +
                      (current ? 'border-l-blue-400 bg-blue-500/10' : 'border-l-transparent hover:bg-slate-800/60')}>
                    <button aria-pressed={current} aria-label={item.displayName + ' ' + item.symbol + ' ' + source}
                      onClick={() => choose(item)} title={item.displayName + ' · ' + source}
                      className="flex h-[51px] min-w-0 flex-1 items-center gap-2 pl-2.5 text-left text-[11px]">
                      <span className={'flex size-7 shrink-0 items-center justify-center rounded-full ' + tone}><Icon size={15} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-slate-100">{item.displayName}</span>
                        <span className="mt-0.5 block truncate text-slate-400">{item.symbol}
                          <span className="mx-1 text-slate-600">·</span>{source}</span>
                      </span>
                      {current ? <CurrentPrice item={item} /> : quote ? (
                        <Price item={item} price={quote.lastPrice} pct={quote.priceChangePercent} />
                      ) : <span className="text-slate-400">{item.market === 'mt5' ? '查看报价' : quote === null ? '暂无报价' : '—'}</span>}
                    </button>
                    <button title={saved ? '移出自选' : '加入自选'} aria-label={(saved ? '移出自选 ' : '加入自选 ') + item.symbol} aria-pressed={saved}
                      onClick={() => toggle(item, saved)} className="flex h-10 w-9 shrink-0 items-center justify-center text-slate-600 hover:text-amber-300">
                      <Star size={14} className={saved ? 'fill-amber-400 text-amber-400' : ''} />
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })}
        {extra.length > 0 && <p className="px-3 py-2 text-[11px] text-slate-400">未收录此代码，可选择报价源直接查询</p>}
        {extra.map(item => (
          <button key={item.key} className="flex w-full items-center justify-between border-b border-slate-800 px-3 py-3 text-xs text-blue-300 hover:bg-slate-800"
            onClick={() => choose(item)}>
            <span>打开 {item.symbol} · {item.market === 'mt5' ? 'MT5 终端' : item.category}</span><ChevronRight size={14} />
          </button>
        ))}
        {!rows.length && !extra.length && <p className="px-4 py-12 text-center text-xs text-slate-400">
          {filter === '自选' && !searching ? '点击品种右侧的星标加入自选' : '未找到品种，请尝试其他分类或代码'}
        </p>}
      </div>
    </section>
  );
}
