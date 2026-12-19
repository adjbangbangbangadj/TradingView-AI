'use client';

import { IndicatorMenu } from './IndicatorMenu';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Database, Eraser, FlaskConical, Search, TrendingUp } from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import { ConnectionIndicator } from './ConnectionIndicator';
import { CustomIndicatorModal } from './CustomIndicatorModal';
import { DataSourceModal } from './DataSourceModal';
import type { IndicatorName } from '@/lib/chart/controller';
import { isTimeframeSupported } from '@/lib/market/catalog';
import { useBacktestStore } from '@/lib/store/backtestStore';
import { useChartStore } from '@/lib/store/chartStore';
import { useMarketStore } from '@/lib/store/marketStore';
import { instrument } from '@/lib/market/watchlist';
import type { Timeframe } from '@/lib/types';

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

const priceFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });

function LivePrice() {
  const lastPrice = useMarketStore((s) => s.lastPrice);
  const priceChange24hPct = useMarketStore((s) => s.priceChange24hPct);
  const pctPositive = (priceChange24hPct ?? 0) >= 0;
  return (
    <>
      <span className="text-sm font-semibold text-slate-100" data-testid="live-price">
        {lastPrice !== null ? priceFormat.format(lastPrice) : '--'}
      </span>
      {priceChange24hPct !== null && (
        <span className={pctPositive ? 'text-emerald-400' : 'text-rose-400'}>
          {pctPositive ? '+' : ''}
          {priceChange24hPct.toFixed(2)}%
        </span>
      )}
    </>
  );
}

export function ChartToolbar({ onSearch }: { onSearch: () => void }) {
  const market = useMarketStore((s) => s.market);
  const symbol = useMarketStore((s) => s.symbol);
  const item = instrument(market, symbol);
  const timeframe = useMarketStore((s) => s.timeframe);
  const connStatus = useMarketStore((s) => s.connStatus);
  const streamProvider = useMarketStore((s) => s.streamProvider);
  const streamMessage = useMarketStore((s) => s.streamMessage);
  const setTimeframe = useMarketStore((s) => s.setTimeframe);

  const aiOverlayCount = useChartStore((s) => s.aiOverlayCount);
  const backtestOverlayCount = useChartStore((s) => s.backtestOverlayCount);
  const clearBacktestResult = useBacktestStore((s) => s.clearResult);
  const { getController } = useChartController();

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


  const clearAi = () => {
    getController()?.clearAiDrawings();
  };

  const clearBacktest = () => {
    getController()?.clearBacktestSignals();
    clearBacktestResult();
  };

  return (
    <>
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 py-1 border-b border-slate-800/90 bg-[#111622] px-2.5 text-slate-200">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 lg:flex-nowrap">
          {/* Brand */}
          <div className="hidden shrink-0 items-center gap-1.5 xl:flex">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-500/20 text-indigo-400 ring-1 ring-indigo-500/30">
              <TrendingUp className="h-4 w-4" />
            </div>
          </div>

          <button onClick={onSearch} aria-label="在右侧搜索品种" title="在右侧行情列表搜索品种"
            className="flex h-8 max-w-60 shrink-0 items-center gap-2 rounded-md px-2 text-sm font-semibold hover:bg-slate-800">
            <Search size={15} className="shrink-0 text-slate-400" />
            <span className="truncate">{symbol}</span>
            <span className="hidden shrink-0 text-xs font-normal text-slate-400 2xl:inline">{item.category}</span>
          </button>
          <div className="flex min-w-[124px] shrink-0 items-baseline gap-1.5 font-mono text-xs">
            <LivePrice />
          </div>

          <div className="h-5 w-px shrink-0 bg-slate-800" />

          {/* Timeframe switcher (ALWAYS pinned & visible across all markets) */}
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

          <div className="hidden h-5 w-px shrink-0 bg-slate-800 xl:block" />

          <IndicatorMenu defaults={QUICK_INDICATORS} onCustom={() => setCustomIndModalOpen(true)} />
        </div>

        {/* Right actions */}
        <div className="flex shrink-0 items-center gap-1.5">

          {backtestOverlayCount > 0 && (
            <button
              type="button"
              onClick={clearBacktest}
              aria-label="清除回测"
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
            aria-label="数据源"
            data-testid="open-datasource-btn"
            title="配置行情数据源"
            className="flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-xs font-medium text-slate-300 transition hover:border-indigo-500/60 hover:text-indigo-200"
          >
            <Database className="h-3.5 w-3.5 text-indigo-400" />
            <span className="hidden xl:inline">数据源</span>
          </button>

          <button
            type="button"
            onClick={clearAi}
            disabled={aiOverlayCount === 0}
            aria-label="清除 AI"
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
