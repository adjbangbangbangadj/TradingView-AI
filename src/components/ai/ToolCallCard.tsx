'use client';

import { CheckCircle2, Clock, Code2, FlaskConical, Layers, Minus, Square, Trash2, Wrench, XCircle } from 'lucide-react';
import type { ToolReceipt } from '@/lib/chart/controller';

interface ToolCallCardProps {
  toolName: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
}

const TOOL_LABELS: Record<string, string> = {
  drawHorizontalLine: '绘制水平价位线',
  drawPriceRange: '标记价格区间',
  addIndicator: '添加/更新指标',
  switchTimeframe: '切换图表周期',
  clearAiDrawings: '清除 AI 画线',
  createCustomIndicator: '创建自定义指标',
  runBacktest: '本地策略回测',
};

function summarizeInput(toolName: string, input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const obj = input as Record<string, unknown>;
  switch (toolName) {
    case 'drawHorizontalLine':
      return `${obj.label ?? ''} @ ${obj.price ?? ''}`.trim();
    case 'drawPriceRange':
      return `${obj.label ?? ''} (${obj.startPrice ?? ''}–${obj.endPrice ?? ''})`.trim();
    case 'addIndicator': {
      const params = Array.isArray(obj.params) && obj.params.length ? `(${obj.params.join(',')})` : '';
      return `${obj.name ?? ''}${params}`;
    }
    case 'switchTimeframe':
      return String(obj.timeframe ?? '');
    case 'createCustomIndicator':
      return `${obj.name ?? obj.id ?? ''} (${obj.pane === 'main' ? '主图' : '副图'})`.trim();
    case 'runBacktest':
      return String(obj.name ?? '策略回测');
    default:
      return '';
  }
}

function ToolIcon({ name }: { name: string }) {
  const cls = 'h-3.5 w-3.5 shrink-0 text-indigo-300';
  switch (name) {
    case 'drawHorizontalLine':
      return <Minus className={cls} />;
    case 'drawPriceRange':
      return <Square className={cls} />;
    case 'addIndicator':
      return <Layers className={cls} />;
    case 'clearAiDrawings':
      return <Trash2 className={cls} />;
    case 'createCustomIndicator':
      return <Code2 className={cls} />;
    case 'runBacktest':
      return <FlaskConical className={cls} />;
    default:
      return <Wrench className={cls} />;
  }
}

export function ToolCallCard({ toolName, state, input, output, errorText }: ToolCallCardProps) {
  const receipt = output && typeof output === 'object' ? (output as Partial<ToolReceipt>) : null;
  const isPending = state === 'input-streaming' || state === 'input-available';
  const isOk = state === 'output-available' && receipt?.ok === true;
  const isFail =
    state === 'output-error' || (state === 'output-available' && receipt?.ok === false);

  const summary = summarizeInput(toolName, input);
  const title = TOOL_LABELS[toolName] ?? toolName;

  return (
    <div
      data-testid={`tool-card-${toolName}`}
      className={`my-1.5 rounded-md border px-2.5 py-2 text-xs ${
        isFail
          ? 'border-rose-500/40 bg-rose-950/40 text-rose-200'
          : isOk
            ? 'border-emerald-500/30 bg-emerald-950/30 text-slate-200'
            : 'border-slate-700/80 bg-slate-900/90 text-slate-300'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <ToolIcon name={toolName} />
          <span className="truncate font-medium">{title}</span>
          {summary && <span className="truncate font-mono text-[11px] text-slate-400">{summary}</span>}
        </div>
        {isPending && <Clock className="h-3.5 w-3.5 shrink-0 animate-pulse text-amber-400" />}
        {isOk && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
        {isFail && <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />}
      </div>

      {isOk && receipt && 'message' in receipt && receipt.message && (
        <div className="mt-1 text-[11px] text-emerald-300/90">{receipt.message}</div>
      )}
      {isFail && (
        <div className="mt-1 text-[11px] text-rose-300">
          {errorText ?? (receipt && 'reason' in receipt ? receipt.reason : '执行失败')}
        </div>
      )}
    </div>
  );
}
