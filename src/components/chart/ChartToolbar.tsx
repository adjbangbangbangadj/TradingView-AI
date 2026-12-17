'use client';

import { Eraser, Layers, TrendingUp } from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import { ConnectionIndicator } from './ConnectionIndicator';
import type { IndicatorName } from '@/lib/chart/controller';
import { useChartStore } from '@/lib/store/chartStore';
import { useMarketStore } from '@/lib/store/marketStore';
import { SYMBOLS, TIMEFRAMES, type SymbolId, type Timeframe } from '@/lib/types';

const QUICK_INDICATORS: { name: IndicatorName; label: string; params?: number[] }[] = [
  { name: 'EMA', label: 'EMA', params: [20, 50] },
  { name: 'MA', label: 'MA', params: [7, 25, 99] },
  { name: 'BOLL', label: 'BOLL' },
  { name: 'VOL', label: 'VOL' },
  { name: 'RSI', label: 'RSI', params: [14] },
  { name: 'MACD', label: 'MACD' },
];

export function ChartToolbar() {
  const symbol = useMarketStore((s) => s.symbol);
  const timeframe = useMarketStore((s) => s.timeframe);
  const connStatus = useMarketStore((s) => s.connStatus);
  const lastPrice = useMarketStore((s) => s.lastPrice);
  const priceChange24hPct = useMarketStore((s) => s.priceChange24hPct);
  const setSymbol = useMarketStore((s) => s.setSymbol);
  const setTimeframe = useMarketStore((s) => s.setTimeframe);

  const activeIndicators = useChartStore((s) => s.activeIndicators);
  const aiOverlayCount = useChartStore((s) => s.aiOverlayCount);
  const { getController } = useChartController();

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

  const pctPositive = (priceChange24hPct ?? 0) >= 0;

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 bg-[#111622] px-3 text-slate-200">
      <div className="flex min-w-0 items-center gap-2 overflow-x-auto">
        {/* Brand */}
        <div className="flex shrink-0 items-center gap-1.5 pr-0.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-500/20 text-indigo-400 ring-1 ring-indigo-500/30">
            <TrendingUp className="h-4 w-4" />
          </div>
          <span className="hidden whitespace-nowrap text-sm font-semibold tracking-tight text-slate-100 xl:inline">
            AI Chart Studio
          </span>
        </div>

        <div className="h-5 w-px bg-slate-800" />

        {/* Symbol switcher */}
        <div className="flex items-center gap-1 rounded-md bg-slate-900/90 p-0.5 ring-1 ring-slate-800">
          {SYMBOLS.map((sym: SymbolId) => (
            <button
              key={sym}
              type="button"
              onClick={() => setSymbol(sym)}
              data-testid={`symbol-${sym}`}
              className={`rounded px-2.5 py-1 text-xs font-semibold transition ${
                symbol === sym
                  ? 'bg-indigo-500 text-white shadow-sm'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
              }`}
            >
              {sym.replace('USDT', '')}
              <span className="opacity-65">/USDT</span>
            </button>
          ))}
        </div>

        {/* Live price readout */}
        <div className="hidden items-baseline gap-2 font-mono text-xs md:flex">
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

        <div className="h-5 w-px bg-slate-800" />

        {/* Timeframe switcher */}
        <div className="flex items-center gap-0.5 rounded-md bg-slate-900/90 p-0.5 ring-1 ring-slate-800">
          {TIMEFRAMES.map((tf: Timeframe) => (
            <button
              key={tf}
              type="button"
              onClick={() => setTimeframe(tf)}
              data-testid={`tf-${tf}`}
              className={`rounded px-2 py-1 text-xs font-medium transition ${
                timeframe === tf
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              {tf}
            </button>
          ))}
        </div>

        <div className="h-5 w-px bg-slate-800" />

        {/* Quick indicator toggles */}
        <div className="flex shrink-0 items-center gap-1">
          <Layers className="mr-0.5 hidden h-3.5 w-3.5 text-slate-500 xl:inline" />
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
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={clearAi}
          disabled={aiOverlayCount === 0}
          data-testid="clear-ai-drawings"
          title="仅清除 AI 生成的画线与区间，保留手动覆盖物"
          className="flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 transition hover:border-amber-500/50 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Eraser className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">清除 AI 画线</span>
          {aiOverlayCount > 0 && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.2 text-[10px] font-semibold text-amber-300">
              {aiOverlayCount}
            </span>
          )}
        </button>

        <ConnectionIndicator status={connStatus} />
      </div>
    </header>
  );
}
