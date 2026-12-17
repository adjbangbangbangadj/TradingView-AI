'use client';

import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Code2,
  Eraser,
  FlaskConical,
  X,
} from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import type { EquityPoint } from '@/lib/sandbox/types';
import { useBacktestStore } from '@/lib/store/backtestStore';

function formatTsShort(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '-';
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${m}-${day} ${h}:${min}`;
}

function formatPct(v: number): string {
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(2)}%`;
}

function EquityCurveSvg({ curve }: { curve: readonly EquityPoint[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 520;
  const height = 132;
  const padL = 44;
  const padR = 12;
  const padT = 12;
  const padB = 20;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const computed = useMemo(() => {
    if (curve.length < 2) return null;
    let minVal = 0;
    let maxVal = 0;
    for (const p of curve) {
      if (p.strategyReturnPct < minVal) minVal = p.strategyReturnPct;
      if (p.strategyReturnPct > maxVal) maxVal = p.strategyReturnPct;
      if (p.buyAndHoldReturnPct < minVal) minVal = p.buyAndHoldReturnPct;
      if (p.buyAndHoldReturnPct > maxVal) maxVal = p.buyAndHoldReturnPct;
    }
    const span = Math.max(1, maxVal - minVal);
    const lo = minVal - span * 0.1;
    const hi = maxVal + span * 0.1;
    const ySpan = hi - lo;

    const toX = (i: number) => padL + (i / (curve.length - 1)) * plotW;
    const toY = (pct: number) => padT + ((hi - pct) / ySpan) * plotH;

    const stratPts = curve.map((p, i) => `${toX(i).toFixed(1)},${toY(p.strategyReturnPct).toFixed(1)}`);
    const bhPts = curve.map((p, i) => `${toX(i).toFixed(1)},${toY(p.buyAndHoldReturnPct).toFixed(1)}`);
    const zeroY = toY(0);
    const areaPath = `M ${toX(0).toFixed(1)},${zeroY.toFixed(1)} L ${stratPts.join(' L ')} L ${toX(curve.length - 1).toFixed(1)},${zeroY.toFixed(1)} Z`;

    return {
      stratPolyline: stratPts.join(' '),
      bhPolyline: bhPts.join(' '),
      areaPath,
      zeroY,
      lo,
      hi,
      toX,
      toY,
    };
  }, [curve, plotH, plotW]);

  if (!computed) {
    return (
      <div className="flex h-[132px] items-center justify-center text-xs text-slate-500">
        数据不足，无法绘制资金曲线
      </div>
    );
  }

  const lastPoint = curve[curve.length - 1]!;
  const isPositive = lastPoint.strategyReturnPct >= 0;
  const strokeColor = isPositive ? '#10b981' : '#f43f5e';
  const hovered = hoverIdx !== null ? curve[hoverIdx] : null;

  return (
    <div className="relative flex flex-col">
      <div className="mb-1 flex items-center justify-between text-[10px] text-slate-400">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: strokeColor }} />
            策略净值 ({formatPct(lastPoint.strategyReturnPct)})
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 bg-slate-400" />
            Buy &amp; Hold ({formatPct(lastPoint.buyAndHoldReturnPct)})
          </span>
        </div>
        {hovered && (
          <span className="font-mono text-[10px] text-slate-300">
            {formatTsShort(hovered.timestamp)} · 策略 {formatPct(hovered.strategyReturnPct)} / B&amp;H{' '}
            {formatPct(hovered.buyAndHoldReturnPct)}
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[132px] w-full select-none rounded border border-slate-800/80 bg-[#0b1019]"
        data-testid="backtest-equity-svg"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * width;
          const clamped = Math.max(padL, Math.min(width - padR, relX));
          const idx = Math.round(((clamped - padL) / plotW) * (curve.length - 1));
          setHoverIdx(Math.max(0, Math.min(curve.length - 1, idx)));
        }}
      >
        <defs>
          <linearGradient id="bt-equity-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.22" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Zero baseline */}
        <line
          x1={padL}
          x2={width - padR}
          y1={computed.zeroY}
          y2={computed.zeroY}
          stroke="#334155"
          strokeWidth="1"
          strokeDasharray="3 3"
        />

        {/* Y-axis labels */}
        <text x={padL - 5} y={padT + 4} textAnchor="end" fill="#64748b" fontSize="9">
          {computed.hi.toFixed(1)}%
        </text>
        <text x={padL - 5} y={computed.zeroY + 3} textAnchor="end" fill="#94a3b8" fontSize="9">
          0%
        </text>
        <text x={padL - 5} y={height - padB + 3} textAnchor="end" fill="#64748b" fontSize="9">
          {computed.lo.toFixed(1)}%
        </text>

        {/* Strategy area */}
        <path d={computed.areaPath} fill="url(#bt-equity-fill)" />

        {/* Buy & Hold curve */}
        <polyline
          fill="none"
          stroke="#64748b"
          strokeWidth="1.2"
          strokeDasharray="4 3"
          points={computed.bhPolyline}
        />

        {/* Strategy curve */}
        <polyline
          fill="none"
          stroke={strokeColor}
          strokeWidth="1.8"
          points={computed.stratPolyline}
        />

        {/* Hover cursor */}
        {hoverIdx !== null && hovered && (
          <>
            <line
              x1={computed.toX(hoverIdx)}
              x2={computed.toX(hoverIdx)}
              y1={padT}
              y2={height - padB}
              stroke="#475569"
              strokeWidth="1"
            />
            <circle
              cx={computed.toX(hoverIdx)}
              cy={computed.toY(hovered.strategyReturnPct)}
              r="3"
              fill={strokeColor}
            />
          </>
        )}

        {/* X-axis start / end date */}
        <text x={padL} y={height - 5} fill="#64748b" fontSize="9">
          {formatTsShort(curve[0]!.timestamp)}
        </text>
        <text x={width - padR} y={height - 5} textAnchor="end" fill="#64748b" fontSize="9">
          {formatTsShort(lastPoint.timestamp)}
        </text>
      </svg>
    </div>
  );
}

export function BacktestReportPanel() {
  const { getController } = useChartController();
  const result = useBacktestStore((s) => s.result);
  const panelOpen = useBacktestStore((s) => s.panelOpen);
  const panelCollapsed = useBacktestStore((s) => s.panelCollapsed);
  const toggleCollapsed = useBacktestStore((s) => s.toggleCollapsed);
  const clearResult = useBacktestStore((s) => s.clearResult);

  const [showCode, setShowCode] = useState(false);
  const [selectedTradeIdx, setSelectedTradeIdx] = useState<number | null>(null);

  if (!panelOpen || !result) return null;

  const m = result.metrics;

  const handleClearAll = () => {
    getController()?.clearBacktestSignals();
    clearResult();
  };

  const handleJumpToTrade = (timestamp: number, tradeIdx: number) => {
    setSelectedTradeIdx(tradeIdx);
    getController()?.scrollToTimestamp(timestamp, 300);
  };

  return (
    <div
      data-testid="backtest-report-panel"
      className="flex shrink-0 flex-col border-t border-slate-700/90 bg-[#0f1420] text-slate-200"
    >
      {/* Header bar */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 bg-[#111622] px-3 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <FlaskConical className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span className="truncate font-semibold text-slate-100" data-testid="backtest-title">
            {result.name}
          </span>
          <span className="hidden rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 sm:inline">
            {result.symbol} · {result.timeframe}
          </span>
          <span
            className="hidden text-[11px] text-slate-400 lg:inline"
            data-testid="backtest-bars-meta"
          >
            {result.barsTested} 根已收盘 K 线 ({result.dateRange.start} ~ {result.dateRange.end})
          </span>
          {result.excludedLiveBar && (
            <span className="hidden rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-300 xl:inline">
              快照隔离（已剔除实时柱）
            </span>
          )}
          {panelCollapsed && (
            <span
              className={`font-mono text-[11px] font-semibold ${
                m.totalReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              收益 {formatPct(m.totalReturnPct)} · 胜率 {m.winRatePct}% · 回撤 -{m.maxDrawdownPct}%
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowCode((v) => !v)}
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition ${
              showCode
                ? 'bg-indigo-500/20 text-indigo-200'
                : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
            }`}
          >
            <Code2 className="h-3 w-3" />
            代码
          </button>
          <button
            type="button"
            onClick={handleClearAll}
            data-testid="clear-backtest-panel-btn"
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300"
          >
            <Eraser className="h-3 w-3" />
            清除回测标记
          </button>
          <button
            type="button"
            onClick={toggleCollapsed}
            data-testid="toggle-backtest-collapse-btn"
            title={panelCollapsed ? '展开回测报告' : '折叠回测报告'}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            {panelCollapsed ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={handleClearAll}
            title="关闭回测面板并清除标记"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Expanded body */}
      {!panelCollapsed && (
        <div className="flex max-h-[250px] flex-col gap-2.5 overflow-y-auto p-3">
          {/* KPI strip */}
          <div className="grid grid-cols-3 gap-2 lg:grid-cols-6">
            <div className="rounded-md border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">总收益率</div>
              <div
                data-testid="kpi-total-return"
                className={`font-mono text-sm font-bold ${
                  m.totalReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatPct(m.totalReturnPct)}
              </div>
              <div className="text-[10px] text-slate-500">
                B&amp;H {formatPct(m.buyAndHoldPct)}
              </div>
            </div>

            <div className="rounded-md border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">胜率</div>
              <div data-testid="kpi-win-rate" className="font-mono text-sm font-bold text-slate-100">
                {m.winRatePct.toFixed(1)}%
              </div>
              <div className="text-[10px] text-slate-500">
                {m.winningTrades} 胜 / {m.losingTrades} 负
              </div>
            </div>

            <div className="rounded-md border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">利润因子 (PF)</div>
              <div className="font-mono text-sm font-bold text-slate-100">
                {m.profitFactor === null ? '∞' : m.profitFactor.toFixed(2)}
              </div>
              <div className="text-[10px] text-slate-500">
                盈亏比 {m.avgWinLossRatio === null ? '∞' : m.avgWinLossRatio.toFixed(2)}
              </div>
            </div>

            <div className="rounded-md border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">最大回撤</div>
              <div
                data-testid="kpi-max-drawdown"
                className="font-mono text-sm font-bold text-amber-300"
              >
                -{m.maxDrawdownPct.toFixed(2)}%
              </div>
              <div className="text-[10px] text-slate-500">
                期末 ${m.finalEquity.toLocaleString('en-US')}
              </div>
            </div>

            <div className="rounded-md border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">已平仓笔数</div>
              <div
                data-testid="kpi-total-trades"
                className="font-mono text-sm font-bold text-slate-100"
              >
                {m.totalTrades}
              </div>
              <div className="text-[10px] text-slate-500">
                {result.openPosition ? '含 1 笔在途持仓' : '当前空仓'}
              </div>
            </div>

            <div className="rounded-md border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">撮合摩擦</div>
              <div className="font-mono text-sm font-bold text-slate-200">
                {result.config.feeBps}/{result.config.slippageBps} bps
              </div>
              <div className="text-[10px] text-slate-500">手续费 / 滑点</div>
            </div>
          </div>

          {showCode ? (
            <pre className="max-h-36 overflow-auto rounded-md border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] leading-relaxed text-indigo-200">
              {result.code}
            </pre>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              {/* SVG Equity Curve */}
              <div className="lg:col-span-6">
                <EquityCurveSvg curve={result.equityCurve} />
              </div>

              {/* Clickable Trade Log */}
              <div className="flex max-h-[154px] flex-col overflow-hidden rounded border border-slate-800/80 bg-[#0b1019] lg:col-span-6">
                <div className="flex items-center justify-between border-b border-slate-800/80 px-2.5 py-1 text-[10px] text-slate-400">
                  <span>交易明细（点击任意行居中定位 K 线）</span>
                  <span>共 {result.trades.length} 笔</span>
                </div>
                <div className="flex-1 overflow-y-auto">
                  {result.trades.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-500">
                      测试区间内暂无已平仓交易记录
                    </div>
                  ) : (
                    <table className="w-full text-left font-mono text-[11px]">
                      <thead className="sticky top-0 bg-slate-900/95 text-[10px] text-slate-400">
                        <tr>
                          <th className="px-2 py-1">#</th>
                          <th className="px-2 py-1">买入时间</th>
                          <th className="px-2 py-1">买价</th>
                          <th className="px-2 py-1">卖价</th>
                          <th className="px-2 py-1">柱数</th>
                          <th className="px-2 py-1 text-right">收益率</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.trades.map((t) => (
                          <tr
                            key={t.index}
                            data-testid={`trade-row-${t.index}`}
                            onClick={() => handleJumpToTrade(t.entryTimestamp, t.index)}
                            className={`cursor-pointer border-t border-slate-800/50 transition hover:bg-indigo-500/15 ${
                              selectedTradeIdx === t.index ? 'bg-indigo-500/20' : ''
                            }`}
                          >
                            <td className="px-2 py-1 text-slate-500">{t.index}</td>
                            <td className="px-2 py-1 text-slate-300">
                              {formatTsShort(t.entryTimestamp)}
                            </td>
                            <td className="px-2 py-1 text-slate-200">{t.entryPrice}</td>
                            <td className="px-2 py-1 text-slate-200">{t.exitPrice}</td>
                            <td className="px-2 py-1 text-slate-400">{t.barsHeld}</td>
                            <td
                              className={`px-2 py-1 text-right font-semibold ${
                                t.returnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {formatPct(t.returnPct)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
