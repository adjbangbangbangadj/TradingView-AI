'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, Code2, Database, Eraser, FlaskConical, Layers, Search, TrendingUp } from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import { ConnectionIndicator } from './ConnectionIndicator';
import { CustomIndicatorModal } from './CustomIndicatorModal';
import { DataSourceModal } from './DataSourceModal';
import type { IndicatorName } from '@/lib/chart/controller';
import { isTimeframeSupported, MARKET_META, normalizeSymbolForMarket } from '@/lib/market/catalog';
import { useBacktestStore } from '@/lib/store/backtestStore';
import { useChartStore } from '@/lib/store/chartStore';
import { useCustomIndicatorStore } from '@/lib/store/customIndicatorStore';
import { useMarketStore } from '@/lib/store/marketStore';
import { MARKETS, type MarketType, type Timeframe } from '@/lib/types';

const PRIMARY_TIMEFRAMES: readonly Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
const EXTRA_TIMEFRAMES: readonly Timeframe[] = ['2m', '3m', '30m'];

const QUICK_INDICATORS: { name: IndicatorName; label: string; params?: number[] }[] = [
  { name: 'EMA', label: 'EMA', params: [20, 50] },
  { name: 'MA', label: 'MA', params: [7, 25, 99] },
  { name: 'BOLL', label: 'BOLL' },
  { name: 'VOL', label: 'VOL' },
  { name: 'RSI', label: 'RSI', params: [14] },
  { name: 'MACD', label: 'MACD' },
];

export function ChartToolbar() {
  const market = useMarketStore((s) => s.market);
  const symbol = useMarketStore((s) => s.symbol);
  const displayName = useMarketStore((s) => s.displayName);
  const timeframe = useMarketStore((s) => s.timeframe);
  const connStatus = useMarketStore((s) => s.connStatus);
  const streamProvider = useMarketStore((s) => s.streamProvider);
  const streamMessage = useMarketStore((s) => s.streamMessage);
  const lastPrice = useMarketStore((s) => s.lastPrice);
  const priceChange24hPct = useMarketStore((s) => s.priceChange24hPct);
  const setMarket = useMarketStore((s) => s.setMarket);
  const setSymbol = useMarketStore((s) => s.setSymbol);
  const setTimeframe = useMarketStore((s) => s.setTimeframe);
  const setErrorMessage = useMarketStore((s) => s.setErrorMessage);

  const activeIndicators = useChartStore((s) => s.activeIndicators);
  const aiOverlayCount = useChartStore((s) => s.aiOverlayCount);
  const backtestOverlayCount = useChartStore((s) => s.backtestOverlayCount);
  const enabledCustomCount = useCustomIndicatorStore(
    (s) => s.indicators.filter((i) => i.enabled).length,
  );
  const clearBacktestResult = useBacktestStore((s) => s.clearResult);
  const { getController } = useChartController();

  const [customTicker, setCustomTicker] = useState('');
  const [dsModalOpen, setDsModalOpen] = useState(false);
  const [customIndModalOpen, setCustomIndModalOpen] = useState(false);
  const [tfMenuOpen, setTfMenuOpen] = useState(false);
  const tfMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!tfMenuOpen) return;
    const onDocClick = (ev: MouseEvent) => {
      if (tfMenuRef.current && !tfMenuRef.current.contains(ev.target as Node)) {
        setTfMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [tfMenuOpen]);

  const meta = MARKET_META[market];

  const handleTickerSubmit = (e: FormEvent) => {
    e.preventDefault();
    const normalized = normalizeSymbolForMarket(market, customTicker);
    if (!normalized) {
      setErrorMessage(`代码 "${customTicker}" 不符合${meta.label}格式（${meta.placeholder}）`);
      return;
    }
    setSymbol(normalized);
    setCustomTicker('');
  };

  const toggleIndicator = (ind: (typeof QUICK_INDICATORS)[number]) => {
    const ctl = getController();
    if (!ctl) return;
    if (ctl.hasIndicator(ind.name)) {
      ctl.removeIndicator(ind.name);
    } else {
      ctl.addIndicator({ name: ind.name, params: ind.params });
    }
  };

  const clearAi = () => {
    getController()?.clearAiDrawings();
  };

  const clearBacktest = () => {
    getController()?.clearBacktestSignals();
    clearBacktestResult();
  };

  const pctPositive = (priceChange24hPct ?? 0) >= 0;

  return (
    <>
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 bg-[#111622] px-2.5 text-slate-200">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {/* Brand */}
          <div className="flex shrink-0 items-center gap-1.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-500/20 text-indigo-400 ring-1 ring-indigo-500/30">
              <TrendingUp className="h-4 w-4" />
            </div>
          </div>

          {/* Market tabs (always visible) */}
          <div className="flex shrink-0 items-center gap-0.5 rounded-md bg-slate-950 p-0.5 ring-1 ring-slate-800">
            {MARKETS.map((m: MarketType) => (
              <button
                key={m}
                type="button"
                onClick={() => setMarket(m)}
                data-testid={`market-${m}`}
                className={`rounded px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition ${
                  market === m
                    ? 'bg-emerald-600/90 text-white shadow-xs'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                }`}
              >
                {MARKET_META[m].label}
              </button>
            ))}
          </div>

          {/* Watchlist pills (bounded horizontal scroll so timeframes never get pushed off-screen) */}
          <div className="flex max-w-[210px] shrink items-center gap-0.5 overflow-x-auto rounded-md bg-slate-900/90 p-0.5 ring-1 ring-slate-800 xl:max-w-[300px] 2xl:max-w-[420px]">
            {meta.watchlist.map((w) => (
              <button
                key={w.symbol}
                type="button"
                onClick={() => setSymbol(w.symbol, w.displayName)}
                data-testid={`symbol-${w.symbol}`}
                className={`shrink-0 rounded px-2 py-1 text-xs font-semibold whitespace-nowrap transition ${
                  symbol === w.symbol
                    ? 'bg-indigo-500 text-white shadow-xs'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>

          {/* Custom symbol input */}
          <form onSubmit={handleTickerSubmit} className="relative flex shrink-0 items-center">
            <Search className="pointer-events-none absolute left-2 h-3 w-3 text-slate-500" />
            <input
              type="text"
              value={customTicker}
              onChange={(e) => setCustomTicker(e.target.value)}
              placeholder={meta.placeholder}
              data-testid="custom-symbol-input"
              className="w-24 rounded-md border border-slate-800 bg-slate-950 py-1 pr-2 pl-6 text-[11px] text-slate-100 placeholder:text-slate-500 focus:w-32 focus:border-indigo-500 focus:outline-none transition-all"
            />
          </form>

          {/* Live price readout */}
          <div className="hidden shrink-0 items-baseline gap-1.5 font-mono text-xs lg:flex">
            {displayName && !meta.watchlist.some((w) => w.symbol === symbol) && (
              <span className="max-w-[80px] truncate font-sans text-[11px] text-slate-400">
                {displayName}
              </span>
            )}
            <span className="text-sm font-semibold text-slate-100" data-testid="live-price">
              {lastPrice !== null ? lastPrice.toLocaleString('en-US', { maximumFractionDigits: 4 }) : '--'}
            </span>
            {priceChange24hPct !== null && (
              <span className={pctPositive ? 'text-emerald-400' : 'text-rose-400'}>
                {pctPositive ? '+' : ''}
                {priceChange24hPct.toFixed(2)}%
              </span>
            )}
          </div>

          <div className="h-5 w-px shrink-0 bg-slate-800" />

          {/* Timeframe switcher (ALWAYS pinned & visible across all 5 markets) */}
          <div className="flex shrink-0 items-center gap-0.5 rounded-md bg-slate-900/90 p-0.5 ring-1 ring-slate-800">
            {PRIMARY_TIMEFRAMES.map((tf: Timeframe) => {
              const supported = isTimeframeSupported(market, tf);
              return (
                <button
                  key={tf}
                  type="button"
                  disabled={!supported}
                  onClick={() => {
                    if (supported) {
                      setTimeframe(tf);
                      setTfMenuOpen(false);
                    }
                  }}
                  data-testid={`tf-${tf}`}
                  title={
                    supported
                      ? `切换到 ${tf}`
                      : 'A 股每个交易日仅 4 小时，4h 与日线重合，请使用 1m–1h 或 1d'
                  }
                  className={`rounded px-1.5 py-1 text-xs font-medium transition ${
                    timeframe === tf
                      ? 'bg-slate-700 text-white'
                      : supported
                        ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                        : 'cursor-not-allowed text-slate-600 line-through opacity-50'
                  }`}
                >
                  {tf}
                </button>
              );
            })}

            <div className="relative" ref={tfMenuRef}>
              <button
                type="button"
                onClick={() => setTfMenuOpen((v) => !v)}
                data-testid="tf-more-btn"
                title="更多分钟周期 (2m / 3m / 30m)"
                className={`flex items-center gap-0.5 rounded px-1.5 py-1 text-xs font-medium transition ${
                  EXTRA_TIMEFRAMES.includes(timeframe)
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                <span>{EXTRA_TIMEFRAMES.includes(timeframe) ? timeframe : '更多'}</span>
                <ChevronDown className="h-3 w-3 opacity-80" />
              </button>

              {tfMenuOpen && (
                <div
                  data-testid="tf-more-menu"
                  className="fixed z-50 mt-1.5 w-24 rounded-md border border-slate-700 bg-[#121826] p-1 shadow-xl"
                >
                  {EXTRA_TIMEFRAMES.map((tf) => {
                    const supported = isTimeframeSupported(market, tf);
                    return (
                      <button
                        key={tf}
                        type="button"
                        disabled={!supported}
                        onClick={() => {
                          if (supported) {
                            setTimeframe(tf);
                            setTfMenuOpen(false);
                          }
                        }}
                        data-testid={`tf-${tf}`}
                        className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs font-medium transition ${
                          timeframe === tf
                            ? 'bg-indigo-500/30 text-indigo-100'
                            : 'text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <span>{tf}</span>
                        <span className="text-[10px] text-slate-500">分钟</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="hidden h-5 w-px shrink-0 bg-slate-800 2xl:block" />

          {/* Quick indicator toggles (overflow-safe on smaller screens) */}
          <div className="hidden min-w-0 items-center gap-1 overflow-x-auto 2xl:flex">
            <Layers className="mr-0.5 hidden h-3.5 w-3.5 text-slate-500 2xl:inline" />
            {QUICK_INDICATORS.map((ind) => {
              const active = activeIndicators.includes(ind.name);
              return (
                <button
                  key={ind.name}
                  type="button"
                  onClick={() => toggleIndicator(ind)}
                  data-testid={`ind-${ind.name}`}
                  className={`rounded border px-1.5 py-1 text-[11px] font-medium whitespace-nowrap transition ${
                    active
                      ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                      : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  {ind.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right actions */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCustomIndModalOpen(true)}
            data-testid="open-custom-indicators-btn"
            title="管理 AI 生成的自定义技术指标（Web Worker 沙箱）"
            className="flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-xs font-medium text-slate-300 transition hover:border-indigo-500/60 hover:text-indigo-200"
          >
            <Code2 className="h-3.5 w-3.5 text-sky-400" />
            <span className="hidden xl:inline">自定义指标</span>
            {enabledCustomCount > 0 && (
              <span className="rounded bg-sky-500/20 px-1 text-[10px] font-semibold text-sky-300">
                {enabledCustomCount}
              </span>
            )}
          </button>

          {backtestOverlayCount > 0 && (
            <button
              type="button"
              onClick={clearBacktest}
              data-testid="clear-backtest-btn"
              title="仅清除策略回测买卖点标记与报告面板，保留用户手绘与 AI 画线"
              className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-950/40 px-2 py-1 text-xs font-medium text-emerald-200 transition hover:bg-emerald-950/70"
            >
              <FlaskConical className="h-3.5 w-3.5 text-emerald-400" />
              <span className="hidden xl:inline">清除回测</span>
              <span className="rounded bg-emerald-500/20 px-1 text-[10px] font-semibold text-emerald-300">
                {backtestOverlayCount}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setDsModalOpen(true)}
            data-testid="open-datasource-btn"
            title="配置美股 / A 股 BYOD 数据源"
            className="flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-xs font-medium text-slate-300 transition hover:border-indigo-500/60 hover:text-indigo-200"
          >
            <Database className="h-3.5 w-3.5 text-indigo-400" />
            <span className="hidden xl:inline">数据源</span>
          </button>

          <button
            type="button"
            onClick={clearAi}
            disabled={aiOverlayCount === 0}
            data-testid="clear-ai-drawings"
            title="仅清除 AI 生成的画线与区间，保留手动覆盖物"
            className="flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-xs font-medium text-slate-300 transition hover:border-amber-500/50 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Eraser className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">清除 AI</span>
            {aiOverlayCount > 0 && (
              <span className="rounded bg-amber-500/20 px-1 text-[10px] font-semibold text-amber-300">
                {aiOverlayCount}
              </span>
            )}
          </button>

          <ConnectionIndicator
            status={connStatus}
            provider={streamProvider}
            message={streamMessage}
          />
        </div>
      </header>

      <DataSourceModal open={dsModalOpen} onClose={() => setDsModalOpen(false)} />
      <CustomIndicatorModal
        open={customIndModalOpen}
        onClose={() => setCustomIndModalOpen(false)}
      />
    </>
  );
}
