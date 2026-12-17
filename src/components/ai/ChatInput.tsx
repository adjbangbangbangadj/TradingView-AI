'use client';

import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { Compass, PenTool, Send, Sparkles, Square } from 'lucide-react';

export function ChatInput({
  disabled,
  isStreaming,
  userOverlayCount,
  onSend,
  onStop,
  onQuickAnalyze,
  onReviewDrawings,
  onMtfDiagnose,
}: {
  disabled: boolean;
  isStreaming: boolean;
  userOverlayCount: number;
  onSend: (text: string) => void;
  onStop: () => void;
  onQuickAnalyze: () => void;
  onReviewDrawings: () => void;
  onMtfDiagnose: () => void;
}) {
  const [text, setText] = useState('');

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed || disabled || isStreaming) return;
    onSend(trimmed);
    setText('');
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="border-t border-slate-800/90 bg-[#111622] p-2.5">
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={onQuickAnalyze}
          disabled={disabled || isStreaming}
          data-testid="quick-analyze-btn"
          className="flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[11px] font-medium text-indigo-200 transition hover:bg-indigo-500/25 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Sparkles className="h-3 w-3" />
          分析盘面
        </button>

        <button
          type="button"
          onClick={onReviewDrawings}
          disabled={disabled || isStreaming}
          data-testid="review-drawings-btn"
          title={
            userOverlayCount > 0
              ? `点评当前图上 ${userOverlayCount} 条手绘线与趋势线投影`
              : '先用左侧工具栏在图上手动画线，再让 AI 点评'
          }
          className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
            userOverlayCount > 0
              ? 'border-sky-500/50 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
              : 'border-slate-700/80 bg-slate-900 text-slate-300 hover:border-slate-600'
          }`}
        >
          <PenTool className="h-3 w-3" />
          点评我的画线
          {userOverlayCount > 0 && (
            <span className="rounded bg-sky-500/25 px-1 text-[10px] font-bold text-sky-200">
              {userOverlayCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onMtfDiagnose}
          disabled={disabled || isStreaming}
          data-testid="mtf-diagnose-btn"
          className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Compass className="h-3 w-3" />
          多周期共振
        </button>
      </div>

      <form onSubmit={handleSubmit} className="flex items-end gap-1.5">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={2}
          disabled={disabled}
          placeholder={disabled ? '请先配置模型并等待图表加载…' : '询问盘面结构、点评手绘线或评估风控…'}
          data-testid="chat-input"
          className="max-h-28 min-h-[44px] flex-1 resize-none rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
        />
        {isStreaming ? (
          <button
            type="button"
            onClick={onStop}
            className="flex h-[44px] w-10 shrink-0 items-center justify-center rounded-lg bg-rose-600/80 text-white transition hover:bg-rose-500"
            title="停止生成"
          >
            <Square className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={disabled || !text.trim()}
            data-testid="chat-send-btn"
            className="flex h-[44px] w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
            title="发送"
          >
            <Send className="h-4 w-4" />
          </button>
        )}
      </form>
    </div>
  );
}
