'use client';

import { Compass, RefreshCw } from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import { getMtfTimeframes, type TrendBias } from '@/lib/market/mtf';
import { useMarketStore } from '@/lib/store/marketStore';
import { useMtfStore } from '@/lib/store/mtfStore';
import type { Timeframe } from '@/lib/types';

function biasPillClass(bias: TrendBias): string {
  if (bias === '偏多') return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
  if (bias === '偏空') return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
  return 'border-slate-700 bg-slate-800/80 text-slate-300';
}

export function MtfResonanceStrip({ onDiagnose }: { onDiagnose: () => void }) {
  const market = useMarketStore((s) => s.market);
  const activeTf = useMarketStore((s) => s.timeframe);
  const setTimeframe = useMarketStore((s) => s.setTimeframe);

  const snapshot = useMtfStore((s) => s.snapshot);
  const loading = useMtfStore((s) => s.loading);
  const refresh = useMtfStore((s) => s.refresh);
  const { getController } = useChartController();

  const expectedTfs = getMtfTimeframes(market);
  const matchesMarket = snapshot?.market === market;

  const handleRefresh = () => {
    void refresh({ force: true, activeCandles: getController()?.getCandles() });
  };

  const alignmentBadgeClass =
    snapshot?.alignment === '多头共振'
      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
      : snapshot?.alignment === '空头共振'
        ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40'
        : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/35';

  return (
    <div
      data-testid="mtf-resonance-strip"
      className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 bg-[#0e131e] px-2.5 text-[11px] text-slate-300"
    >
      <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
        <span className="shrink-0 font-semibold text-slate-400">MTF 共振</span>

        {expectedTfs.map((tf: Timeframe) => {
          const digest = matchesMarket
            ? snapshot?.digests.find((d) => d.timeframe === tf)
            : undefined;
          const isActive = tf === activeTf;
          return (
            <button
              key={tf}
              type="button"
              onClick={() => setTimeframe(tf)}
              data-testid={`mtf-pill-${tf}`}
              title={`点击切换至 ${tf} 周期`}
              className={`flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] transition ${
                digest?.ok
                  ? biasPillClass(digest.bias)
                  : 'border-slate-800 bg-slate-900/70 text-slate-500'
              } ${isActive ? 'ring-1 ring-indigo-400' : ''}`}
            >
              <span className="font-semibold uppercase">{tf}</span>
              <span className="font-sans">
                {loading && !digest ? '…' : digest?.ok ? digest.bias : '待刷'}
              </span>
            </button>
          );
        })}

        {matchesMarket && snapshot && (
          <span
            data-testid="mtf-alignment-badge"
            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${alignmentBadgeClass}`}
          >
            {snapshot.alignment}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={handleRefresh}
          disabled={loading}
          title="重新拉取多周期摘要"
          data-testid="mtf-refresh-btn"
          className="rounded p-1 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
        </button>

        <button
          type="button"
          onClick={onDiagnose}
          data-testid="strip-mtf-diagnose-btn"
          className="flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold text-indigo-200 transition hover:bg-indigo-500/25"
        >
          <Compass className="h-3 w-3" />
          多周期共振诊断
        </button>
      </div>
    </div>
  );
}
