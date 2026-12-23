'use client';

import { ArrowDownRight, ArrowUpRight, BellRing, Crosshair, Sparkles, X } from 'lucide-react';
import { drawingKindLabel } from '@/lib/chart/userDrawings';
import { useAlertStore, type AlertLogEntry } from '@/lib/store/alertStore';

export function buildAlertDiagnosisPrompt(entry: AlertLogEntry): string {
  const dirText = entry.direction === 'up' ? '向上突破' : '向下跌破';
  const kind = drawingKindLabel(entry.drawingName);
  const note = entry.note ? `，备注「${entry.note}」` : '';
  return (
    `【实时触线预警诊断】标的 ${entry.symbol} 最新价 ${entry.hitPrice} ${dirText}了我在「${kind}」设置的「${entry.levelLabel}」（目标位 ${entry.targetPrice}${note}）。` +
    '请结合当前最新盘面、量价动能、EMA20/EMA50/RSI14/ATR14 以及其他可见画线，快速评估此次触线属于有效突破还是假突破/流动性扫损，并给出接下来的防守位与风控建议。'
  );
}

export function AlertToastStack({
  onJump,
  onDiagnose,
}: {
  onJump: (entry: AlertLogEntry) => void;
  onDiagnose: (prompt: string) => void;
}) {
  const toasts = useAlertStore((s) => s.toasts);
  const dismissToast = useAlertStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      data-testid="alert-toast-stack"
      className="pointer-events-none absolute top-11 right-3 z-30 flex w-72 flex-col gap-2"
    >
      {toasts.map((t) => {
        const isUp = t.direction === 'up';
        return (
          <div
            key={t.id}
            data-testid={`alert-toast-${t.drawingId}`}
            className={`pointer-events-auto rounded-lg border p-2.5 text-xs shadow-2xl backdrop-blur ${
              isUp
                ? 'border-emerald-500/50 bg-[#0d1f1b]/95 text-emerald-100'
                : 'border-rose-500/50 bg-[#231117]/95 text-rose-100'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <BellRing className={`h-3.5 w-3.5 shrink-0 ${isUp ? 'text-emerald-400' : 'text-rose-400'}`} />
                <span className="truncate font-semibold">
                  {t.symbol} · {t.levelLabel}
                </span>
                {isUp ? (
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <ArrowDownRight className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="text-slate-400 hover:text-white"
                aria-label="关闭预警提示"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-1 font-mono text-[11px] text-slate-300">
              {isUp ? '上穿' : '下破'} {t.targetPrice}（现价 {t.hitPrice}）
              {t.note && <div className="mt-0.5 font-sans text-[10px] text-amber-200/90">{t.note}</div>}
            </div>

            <div className="mt-2 flex items-center gap-1.5">
              <button
                type="button"
                data-testid="alert-toast-jump"
                onClick={() => {
                  onJump(t);
                  dismissToast(t.id);
                }}
                className="flex items-center gap-1 rounded border border-slate-600/80 bg-slate-900/70 px-2 py-0.5 text-[10px] text-slate-200 hover:border-slate-400"
              >
                <Crosshair className="h-3 w-3" />
                定位画线
              </button>
              <button
                type="button"
                data-testid="alert-toast-diagnose"
                onClick={() => {
                  onDiagnose(buildAlertDiagnosisPrompt(t));
                  dismissToast(t.id);
                }}
                className="flex items-center gap-1 rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-indigo-500"
              >
                <Sparkles className="h-3 w-3" />
                AI 异动诊断
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
