'use client';

import { useEffect, useRef } from 'react';
import { getToolName, isToolUIPart, type UIMessage } from 'ai';
import { Bot, Sparkles, User } from 'lucide-react';
import { ToolCallCard } from './ToolCallCard';
import { PlaybookCitationBadge } from '@/components/playbook/PlaybookCitationBadge';
import { usePlaybookStore } from '@/lib/store/playbookStore';

function renderFormattedText(text: string) {
  return text.split('\n').map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={i} className="h-1.5" />;
    const isHeading = /^#{1,3}\s+/.test(trimmed);
    const clean = trimmed.replace(/^#{1,3}\s+/, '');
    const tokens = clean.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return (
      <p key={i} className={isHeading ? 'mt-2 font-semibold text-slate-100' : 'leading-relaxed'}>
        {tokens.map((tok, j) => {
          if (tok.startsWith('**') && tok.endsWith('**')) {
            return (
              <strong key={j} className="font-semibold text-slate-100">
                {tok.slice(2, -2)}
              </strong>
            );
          }
          if (tok.startsWith('`') && tok.endsWith('`')) {
            return (
              <code
                key={j}
                className="rounded bg-slate-800 px-1 py-0.5 font-mono text-[11px] text-indigo-300"
              >
                {tok.slice(1, -1)}
              </code>
            );
          }
          return <span key={j}>{tok}</span>;
        })}
      </p>
    );
  });
}

export function ChatMessageList({
  messages,
  isStreaming,
  onQuickAnalyze,
}: {
  messages: UIMessage[];
  isStreaming: boolean;
  onQuickAnalyze: () => void;
}) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const citationsByUserMsgId = usePlaybookStore((s) => s.citationsByUserMsgId);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isStreaming]);

  if (messages.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-5 text-center">
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
          <Sparkles className="h-5 w-5" />
        </div>
        <h3 className="text-sm font-semibold text-slate-200">AI 看盘助手就绪</h3>
        <p className="mt-1.5 max-w-[260px] text-xs leading-relaxed text-slate-400">
          每次对话自动注入当前 K 线快照与确定性指标（EMA20/50、RSI14、ATR14、摆动高低点），模型可直接调用画线与指标工具。
        </p>
        <button
          type="button"
          onClick={onQuickAnalyze}
          data-testid="empty-quick-analyze"
          className="mt-4 flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500"
        >
          <Sparkles className="h-3.5 w-3.5" />
          分析当前盘面
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 space-y-3 overflow-y-auto px-3 py-3" data-testid="chat-message-list">
      {messages.map((m, msgIdx) => {
        const isUser = m.role === 'user';
        const prevUserId =
          !isUser && msgIdx > 0 && messages[msgIdx - 1]?.role === 'user'
            ? messages[msgIdx - 1]!.id
            : undefined;
        const turnCitations = prevUserId ? citationsByUserMsgId[prevUserId] : undefined;
        return (
          <div key={m.id} className={`flex gap-2 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}>
            <div
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
                isUser
                  ? 'bg-indigo-600/30 text-indigo-300 ring-1 ring-indigo-500/40'
                  : 'bg-slate-800 text-emerald-300 ring-1 ring-slate-700'
              }`}
            >
              {isUser ? <User className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
            </div>

            <div
              className={`min-w-0 max-w-[88%] rounded-lg px-3 py-2 text-xs ${
                isUser
                  ? 'bg-indigo-600/25 text-slate-100 ring-1 ring-indigo-500/30'
                  : 'bg-[#151c2c] text-slate-300 ring-1 ring-slate-800'
              }`}
            >
              {turnCitations && turnCitations.length > 0 && (
                <PlaybookCitationBadge chunks={turnCitations} />
              )}
              {m.parts.map((part, idx) => {
                if (part.type === 'text') {
                  if (!part.text) return null;
                  return (
                    <div key={idx} className="space-y-0.5 break-words">
                      {renderFormattedText(part.text)}
                    </div>
                  );
                }
                if (isToolUIPart(part)) {
                  const name = getToolName(part);
                  return (
                    <ToolCallCard
                      key={part.toolCallId}
                      toolName={name}
                      state={part.state}
                      input={'input' in part ? part.input : undefined}
                      output={'output' in part ? part.output : undefined}
                      errorText={'errorText' in part ? part.errorText : undefined}
                    />
                  );
                }
                return null;
              })}
            </div>
          </div>
        );
      })}
      {isStreaming && (
        <div className="flex items-center gap-1.5 pl-8 text-[11px] text-slate-400">
          <span className="h-1.5 w-1.5 animate-ping rounded-full bg-indigo-400" />
          思考与执行工具中…
        </div>
      )}
      <div ref={bottomRef} />
    </div>
  );
}
