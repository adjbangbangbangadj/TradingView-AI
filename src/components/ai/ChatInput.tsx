'use client';

import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { Send, Sparkles, Square } from 'lucide-react';

export function ChatInput({
  disabled,
  isStreaming,
  onSend,
  onStop,
  onQuickAnalyze,
}: {
  disabled: boolean;
  isStreaming: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  onQuickAnalyze: () => void;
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
      <div className="mb-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onQuickAnalyze}
          disabled={disabled || isStreaming}
          data-testid="quick-analyze-btn"
          className="flex items-center gap-1.5 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-200 transition hover:bg-indigo-500/25 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Sparkles className="h-3 w-3" />
          分析当前盘面
        </button>
        <span className="text-[10px] text-slate-500">Enter 发送 · Shift+Enter 换行</span>
      </div>

      <form onSubmit={handleSubmit} className="flex items-end gap-1.5">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={2}
          disabled={disabled}
          placeholder={disabled ? '请先配置模型并等待图表加载…' : '询问盘面结构、要求画支撑阻力或评估风控…'}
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
