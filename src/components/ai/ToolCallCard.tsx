'use client';

import { useState } from 'react';
import {
  AlignJustify,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  FlaskConical,
  GitBranch,
  Layers,
  Minus,
  Plug,
  SlidersHorizontal,
  Square,
  Target,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { ToolReceipt } from '@/lib/chart/controller';
import { parseNamespacedToolName } from '@/lib/mcp/naming';
import type { McpToolReceipt } from '@/lib/mcp/types';
import { useMcpStore } from '@/lib/store/mcpStore';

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
  drawFibRetracement: '绘制斐波那契回撤',
  drawFibExtension: '绘制斐波那契扩展',
  drawFibChannel: '绘制斐波那契通道',
  drawPositionPlan: '绘制盈亏比推演箱',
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
    case 'drawFibRetracement':
      return `${obj.label ?? obj.preset ?? 'classic'} (${obj.startPrice ?? ''} → ${obj.endPrice ?? ''})`.trim();
    case 'drawFibExtension': {
      const a = (obj.pointA as { price?: number } | undefined)?.price ?? '';
      const b = (obj.pointB as { price?: number } | undefined)?.price ?? '';
      const c = (obj.pointC as { price?: number } | undefined)?.price ?? '';
      return `${obj.label ?? 'FibExt'} (${a} → ${b} → ${c})`.trim();
    }
    case 'drawFibChannel': {
      const a = (obj.pointA as { price?: number } | undefined)?.price ?? '';
      const b = (obj.pointB as { price?: number } | undefined)?.price ?? '';
      return `${obj.label ?? 'Fib通道'} (${a} → ${b})`.trim();
    }
    case 'drawPositionPlan':
      return `${obj.side === 'short' ? '空头' : '多头'} E:${obj.entryPrice ?? ''} SL:${obj.stopLoss ?? ''} TP:${obj.takeProfit ?? ''}`.trim();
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
    default: {
      const entries = Object.entries(obj).slice(0, 2);
      if (entries.length === 0) return '';
      return entries
        .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
        .join(', ')
        .slice(0, 60);
    }
  }
}

function ToolIcon({ name, isMcp }: { name: string; isMcp: boolean }) {
  if (isMcp) {
    return <Plug className="h-3.5 w-3.5 shrink-0 text-cyan-300" />;
  }
  const cls = 'h-3.5 w-3.5 shrink-0 text-indigo-300';
  switch (name) {
    case 'drawHorizontalLine':
      return <Minus className={cls} />;
    case 'drawPriceRange':
      return <Square className={cls} />;
    case 'drawFibRetracement':
      return <AlignJustify className={cls} />;
    case 'drawFibExtension':
      return <GitBranch className={cls} />;
    case 'drawFibChannel':
      return <SlidersHorizontal className={cls} />;
    case 'drawPositionPlan':
      return <Target className={cls} />;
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
  const [expanded, setExpanded] = useState(false);
  const parsedMcp = parseNamespacedToolName(toolName);
  const storeServerName = useMcpStore((s) =>
    parsedMcp ? s.getServerName(parsedMcp.serverId) : undefined,
  );

  if (parsedMcp) {
    const mcpOut =
      output && typeof output === 'object' ? (output as Partial<McpToolReceipt>) : null;
    const serverLabel = mcpOut?.serverName ?? storeServerName ?? parsedMcp.serverId;
    const rawToolLabel = mcpOut?.tool ?? parsedMcp.toolName;
    const isPending = state === 'input-streaming' || state === 'input-available';
    const isOk = state === 'output-available' && mcpOut?.ok !== false;
    const isFail =
      state === 'output-error' || (state === 'output-available' && mcpOut?.ok === false);
    const summary = summarizeInput(toolName, input);
    const previewText = mcpOut?.preview ?? mcpOut?.text ?? '';
    const fullText = mcpOut?.text ?? '';
    const hasMore = fullText.length > previewText.length;

    return (
      <div
        data-testid={`tool-card-${toolName}`}
        data-mcp-tool="true"
        className={`my-1.5 rounded-md border px-2.5 py-2 text-xs ${
          isFail
            ? 'border-rose-500/40 bg-rose-950/40 text-rose-200'
            : isOk
              ? 'border-cyan-500/35 bg-cyan-950/25 text-slate-200'
              : 'border-slate-700/80 bg-slate-900/90 text-slate-300'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <ToolIcon name={toolName} isMcp />
            <span className="shrink-0 rounded bg-cyan-500/20 px-1.5 py-0.2 text-[10px] font-semibold text-cyan-200">
              [MCP · {serverLabel}]
            </span>
            <span className="truncate font-mono font-medium text-slate-100">{rawToolLabel}</span>
            {summary && (
              <span className="truncate font-mono text-[10px] text-slate-400">({summary})</span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {mcpOut?.latencyMs !== undefined && (
              <span className="font-mono text-[10px] text-slate-400">{mcpOut.latencyMs}ms</span>
            )}
            {mcpOut?.truncated && (
              <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-300">
                已截断
              </span>
            )}
            {isPending && <Clock className="h-3.5 w-3.5 animate-pulse text-amber-400" />}
            {isOk && <CheckCircle2 className="h-3.5 w-3.5 text-cyan-400" />}
            {isFail && <XCircle className="h-3.5 w-3.5 text-rose-400" />}
          </div>
        </div>

        {(previewText || errorText) && (
          <div className="mt-1.5 rounded bg-slate-950/70 px-2 py-1.5 font-mono text-[11px] leading-relaxed text-slate-300">
            <div className="whitespace-pre-wrap break-words">
              {errorText ?? (expanded ? fullText : previewText)}
            </div>
            {hasMore && !errorText && (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="mt-1 flex items-center gap-0.5 font-sans text-[10px] text-cyan-300 hover:text-cyan-200"
              >
                {expanded ? (
                  <>
                    <ChevronUp className="h-3 w-3" /> 收起输出
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3 w-3" /> 展开完整输出 ({fullText.length} chars)
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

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
          <ToolIcon name={toolName} isMcp={false} />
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
