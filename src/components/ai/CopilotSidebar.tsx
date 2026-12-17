'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls } from 'ai';
import { AlertCircle, RotateCcw, Settings2 } from 'lucide-react';
import { ByokSettingsModal } from './ByokSettingsModal';
import { ChatInput } from './ChatInput';
import { ChatMessageList } from './ChatMessageList';
import { PersonaSelect } from './PersonaSelect';
import { useChartController } from '@/components/chart/ChartControllerProvider';
import { buildChartContext, serializeContext } from '@/lib/ai/contextSerializer';
import { ANALYZE_PROMPT } from '@/lib/ai/personas';
import { executeChartTool, MAX_TOOL_STEPS, shouldAutoContinue } from '@/lib/ai/toolRuntime';
import { useChartStore } from '@/lib/store/chartStore';
import { useMarketStore } from '@/lib/store/marketStore';
import { useSettingsStore } from '@/lib/store/settingsStore';

export function CopilotSidebar() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { getController } = useChartController();

  const chartReady = useChartStore((s) => s.ready);
  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);
  const hasHydrated = useSettingsStore((s) => s.hasHydrated);

  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? null;

  const buildSnapshot = useCallback(() => {
    const ctl = getController();
    const { symbol, timeframe, priceChange24hPct } = useMarketStore.getState();
    const candles = ctl?.getCandles() ?? [];
    if (candles.length === 0) return '';
    const ctx = buildChartContext({
      symbol,
      timeframe,
      candles,
      overlays: ctl?.listOverlays() ?? [],
      priceChange24hPct,
    });
    return serializeContext(ctx);
  }, [getController]);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: '/api/chat',
        prepareSendMessagesRequest: ({ messages }) => {
          const settings = useSettingsStore.getState();
          const profile = settings.getActiveProfile();
          return {
            body: {
              messages,
              profile: profile
                ? {
                    baseUrl: profile.baseUrl,
                    apiKey: profile.apiKey || undefined,
                    modelId: profile.modelId,
                    temperature: profile.temperature,
                  }
                : undefined,
              personaPrompt: settings.getActivePersonaPrompt(),
              chartContext: buildSnapshot(),
            },
          };
        },
      }),
    [buildSnapshot],
  );

  const addToolOutputRef = useRef<
    ((opts: { tool: string; toolCallId: string; output: unknown }) => void | PromiseLike<void>) | null
  >(null);

  const { messages, sendMessage, status, stop, error, setMessages, addToolOutput, clearError } =
    useChat({
      transport,
      sendAutomaticallyWhen: ({ messages: msgs }) =>
        shouldAutoContinue(msgs, lastAssistantMessageIsCompleteWithToolCalls, MAX_TOOL_STEPS),
      onToolCall: ({ toolCall }) => {
        if (toolCall.dynamic) return;
        const name = toolCall.toolName;
        const id = toolCall.toolCallId;
        const input = toolCall.input;
        void (async () => {
          const receipt = await executeChartTool(getController(), name, input);
          addToolOutputRef.current?.({
            tool: name,
            toolCallId: id,
            output: receipt,
          });
        })();
      },
    });

  useEffect(() => {
    addToolOutputRef.current = addToolOutput as unknown as typeof addToolOutputRef.current;
  }, [addToolOutput]);

  const isStreaming = status === 'submitted' || status === 'streaming';

  const handleSend = (text: string) => {
    if (!activeProfile) {
      setSettingsOpen(true);
      return;
    }
    clearError();
    void sendMessage({ text });
  };

  const handleQuickAnalyze = () => {
    handleSend(ANALYZE_PROMPT);
  };

  return (
    <aside
      className="flex h-full flex-col border-l border-slate-800/90 bg-[#0f1420] text-slate-200"
      data-testid="copilot-sidebar"
    >
      {/* Top bar: BYOK profile + persona */}
      <div className="space-y-2 border-b border-slate-800/90 bg-[#111622] p-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            data-testid="open-byok-btn"
            className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-left text-xs transition hover:border-indigo-500/60"
          >
            <Settings2 className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-slate-100">
                {hasHydrated && activeProfile ? activeProfile.name : '配置 BYOK 模型'}
              </div>
              <div className="truncate font-mono text-[10px] text-slate-400">
                {hasHydrated && activeProfile ? activeProfile.modelId : '点击设置 Base URL / Key'}
              </div>
            </div>
          </button>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                clearError();
                setMessages([]);
              }}
              title="清空对话"
              className="rounded-md border border-slate-800 bg-slate-900 p-2 text-slate-400 transition hover:border-slate-700 hover:text-slate-200"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <PersonaSelect />
      </div>

      {/* Messages */}
      <ChatMessageList
        messages={messages}
        isStreaming={isStreaming}
        onQuickAnalyze={handleQuickAnalyze}
      />

      {/* Error banner */}
      {error && (
        <div className="mx-2.5 mb-2 flex items-start gap-2 rounded-md border border-rose-500/40 bg-rose-950/60 px-2.5 py-2 text-[11px] text-rose-200">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
          <div className="min-w-0 flex-1 break-words">{error.message}</div>
        </div>
      )}

      {/* Input */}
      <ChatInput
        disabled={!chartReady || !activeProfile}
        isStreaming={isStreaming}
        onSend={handleSend}
        onStop={() => void stop()}
        onQuickAnalyze={handleQuickAnalyze}
      />

      <ByokSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </aside>
  );
}
