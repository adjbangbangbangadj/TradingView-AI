'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from 'ai';
import { AlertCircle, BookOpen, List, MessageSquare, Plug, RotateCcw, Settings2 } from 'lucide-react';
import { ByokSettingsModal } from './ByokSettingsModal';
import { ChatInput } from './ChatInput';
import { ChatMessageList } from './ChatMessageList';
import { McpToolboxModal } from './McpToolboxModal';
import { PersonaSelect } from './PersonaSelect';
import { MarketWatchlist } from '@/components/chart/MarketWatchlist';
import { useChartController } from '@/components/chart/ChartControllerProvider';
import { PlaybookManager } from '@/components/playbook/PlaybookManager';
import { buildChartContext, serializeContext, type ChartContext } from '@/lib/ai/contextSerializer';
import { ANALYZE_PROMPT, MTF_DIAGNOSE_PROMPT, REVIEW_DRAWINGS_PROMPT } from '@/lib/ai/personas';
import {
  executeChartTool,
  resolveMaxToolSteps,
  shouldAutoContinue,
  shouldClientHandleToolCall,
} from '@/lib/ai/toolRuntime';
import { mtfCacheKey, serializeMtfDigest } from '@/lib/market/mtf';
import { MCP_CLIENT_HEADER, MCP_CLIENT_HEADER_VALUE } from '@/lib/mcp/types';
import { retrievePlaybookContext } from '@/lib/playbook/retriever';
import { useChartStore } from '@/lib/store/chartStore';
import { useDataSourceStore } from '@/lib/store/dataSourceStore';
import { useMarketStore } from '@/lib/store/marketStore';
import { useMcpStore } from '@/lib/store/mcpStore';
import { useMtfStore } from '@/lib/store/mtfStore';
import { usePlaybookStore } from '@/lib/store/playbookStore';
import { useSettingsStore } from '@/lib/store/settingsStore';

function extractLastUserText(messages: readonly UIMessage[]): { id?: string; text: string } {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'user') {
      const text = m.parts
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join('\n');
      return { id: m.id, text };
    }
  }
  return { text: '' };
}

export function CopilotSidebar({
  mtfTriggerNonce = 0,
  searchNonce = 0,
  planEvalTrigger,
}: {
  mtfTriggerNonce?: number;
  searchNonce?: number;
  planEvalTrigger?: { nonce: number; prompt: string };
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'watchlist' | 'chat' | 'playbook'>('watchlist');
  useEffect(() => {
    if (searchNonce) setActiveTab('watchlist');
  }, [searchNonce]);
  const { getController } = useChartController();

  const chartReady = useChartStore((s) => s.ready);
  const userOverlayCount = useChartStore((s) => s.userOverlayCount);
  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);
  const hasHydrated = useSettingsStore((s) => s.hasHydrated);

  const playbookDocs = usePlaybookStore((s) => s.docs);
  const hydratePlaybooks = usePlaybookStore((s) => s.hydrate);
  const clearTurnCitations = usePlaybookStore((s) => s.clearTurnCitations);

  const hydrateMcp = useMcpStore((s) => s.hydrate);
  const activeMcpToolCount = useMcpStore((s) => {
    const { servers, localMcpEnabled } = s;
    return servers
      .filter((srv) => srv.config.enabled && (srv.config.transport !== 'stdio' || localMcpEnabled))
      .reduce((sum, srv) => sum + srv.tools.filter((t) => t.enabled).length, 0);
  });

  useEffect(() => {
    void hydratePlaybooks();
    void hydrateMcp();
  }, [hydratePlaybooks, hydrateMcp]);

  const activePlaybookCount = playbookDocs.filter((d) => d.enabled).length;
  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? null;

  const buildSnapshot = useCallback((): { ctx: ChartContext | null; text: string } => {
    const ctl = getController();
    const { market, symbol, displayName, timeframe, priceChange24hPct, liveCandle } =
      useMarketStore.getState();
    const providerId = useDataSourceStore.getState().getSourceForMarket(market).provider;
    const rawCandles = ctl?.getCandles() ?? [];
    if (rawCandles.length === 0) return { ctx: null, text: '' };

    // KLineChart's getDataList() is updated synchronously on every live tick; only append
    // marketStore.liveCandle if it rolled to a newer bar not yet reflected in rawCandles.
    const candles = [...rawCandles];
    if (liveCandle) {
      const last = candles[candles.length - 1]!;
      if (liveCandle.timestamp > last.timestamp) {
        candles.push(liveCandle);
      }
    }

    const ctx = buildChartContext({
      market,
      providerId,
      symbol,
      displayName,
      timeframe,
      candles,
      overlays: ctl?.listOverlays() ?? [],
      userDrawings: ctl?.listUserDrawings() ?? [],
      priceChange24hPct,
    });
    return { ctx, text: serializeContext(ctx) };
  }, [getController]);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: '/api/chat',
        prepareSendMessagesRequest: ({ messages }) => {
          const settings = useSettingsStore.getState();
          const profile = settings.getActiveProfile();
          const snapshot = buildSnapshot();
          const lastUser = extractLastUserText(messages);
          const retrieval = retrievePlaybookContext({
            docs: usePlaybookStore.getState().docs,
            userQuery: lastUser.text,
            chartContext: snapshot.ctx,
          });
          if (lastUser.id && retrieval.allChunks.length > 0) {
            usePlaybookStore.getState().setTurnCitations(lastUser.id, retrieval.allChunks);
          }

          // Attach compact MTF digest when snapshot matches active instrument
          const { market, symbol, timeframe } = useMarketStore.getState();
          const provider = useDataSourceStore.getState().getSourceForMarket(market).provider;
          const mtfSnap = useMtfStore.getState().snapshot;
          const mtfContext =
            mtfSnap && mtfSnap.key === mtfCacheKey(market, symbol, provider)
              ? serializeMtfDigest(mtfSnap, timeframe)
              : '';

            const mcpState = useMcpStore.getState();

            return {
              headers: {
                [MCP_CLIENT_HEADER]: MCP_CLIENT_HEADER_VALUE,
              },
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
                playbookContext: retrieval.promptBlock,
                mtfContext,
                chartContext: snapshot.text,
                mcpServers: mcpState.getActiveBundles(),
                blockPrivateMcpHosts: mcpState.blockPrivateHosts,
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
        shouldAutoContinue(
          msgs,
          lastAssistantMessageIsCompleteWithToolCalls,
          resolveMaxToolSteps(useMcpStore.getState().getActiveToolCount()),
        ),
      onToolCall: ({ toolCall }) => {
        if (!shouldClientHandleToolCall(toolCall)) return;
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

  const handleSend = useCallback(
    (text: string) => {
      if (!activeProfile) {
        setSettingsOpen(true);
        return;
      }
      setActiveTab('chat');
      clearError();
      void sendMessage({ text });
    },
    [activeProfile, clearError, sendMessage],
  );

  const handleQuickAnalyze = () => {
    handleSend(ANALYZE_PROMPT);
  };

  const handleReviewDrawings = () => {
    handleSend(REVIEW_DRAWINGS_PROMPT);
  };

  const handleMtfDiagnose = useCallback(() => {
    if (!activeProfile) {
      setSettingsOpen(true);
      return;
    }
    setActiveTab('chat');
    void useMtfStore
      .getState()
      .refresh({ activeCandles: getController()?.getCandles() })
      .finally(() => {
        clearError();
        void sendMessage({ text: MTF_DIAGNOSE_PROMPT });
      });
  }, [activeProfile, clearError, getController, sendMessage]);

  const lastTriggerRef = useRef(mtfTriggerNonce);
  useEffect(() => {
    if (mtfTriggerNonce > lastTriggerRef.current) {
      lastTriggerRef.current = mtfTriggerNonce;
      handleMtfDiagnose();
    }
  }, [mtfTriggerNonce, handleMtfDiagnose]);

  const lastPlanNonceRef = useRef(planEvalTrigger?.nonce ?? 0);
  useEffect(() => {
    if (planEvalTrigger && planEvalTrigger.nonce > lastPlanNonceRef.current && planEvalTrigger.prompt) {
      lastPlanNonceRef.current = planEvalTrigger.nonce;
      handleSend(planEvalTrigger.prompt);
    }
  }, [planEvalTrigger, handleSend]);

  return (
    <aside
      className="flex h-full flex-col border-l border-slate-800/90 bg-[#0f1420] text-slate-200"
      data-testid="copilot-sidebar"
    >
      {/* Top bar: Tab switch + BYOK profile */}
      <div className="space-y-2 border-b border-slate-800/90 bg-[#111622] p-2.5">
        <div className="grid grid-cols-3 gap-1">
          <button type="button" aria-pressed={activeTab === 'watchlist'} onClick={() => setActiveTab('watchlist')}
            data-testid="tab-watchlist"
            className={`flex items-center justify-center gap-1.5 rounded py-1.5 text-xs font-semibold transition ${activeTab === 'watchlist'
              ? 'bg-blue-500/15 text-blue-300' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'}`}>
            <List className="h-4 w-4" />行情
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            aria-pressed={activeTab === 'chat'}
            data-testid="tab-chat"
            className={`flex items-center justify-center gap-1 rounded py-1.5 text-xs font-semibold transition ${
              activeTab === 'chat'
                ? 'bg-blue-500/15 text-blue-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            AI 对话
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('playbook')}
            aria-pressed={activeTab === 'playbook'}
            data-testid="tab-playbook"
            className={`flex items-center justify-center gap-1 rounded py-1.5 text-xs font-semibold transition ${
              activeTab === 'playbook'
                ? 'bg-blue-500/15 text-blue-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            交易体系
            {activePlaybookCount > 0 && (
              <span
                data-testid="active-playbook-badge"
                className={`rounded-full px-1.5 text-[10px] font-bold ${
                  activeTab === 'playbook'
                    ? 'bg-white/20 text-white'
                    : 'bg-emerald-500/20 text-emerald-300'
                }`}
              >
                {activePlaybookCount}
              </span>
            )}
          </button>
        </div>

        {activeTab === 'chat' && (
          <>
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

              <button
                type="button"
                onClick={() => setMcpModalOpen(true)}
                data-testid="open-mcp-btn"
                title="配置 MCP 外部工具箱（财经新闻 / 财报 / 外部因子）"
                className="flex shrink-0 items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-2 text-xs font-medium text-slate-300 transition hover:border-cyan-500/60 hover:text-cyan-200"
              >
                <Plug className="h-3.5 w-3.5 text-cyan-400" />
                <span>MCP</span>
                {activeMcpToolCount > 0 && (
                  <span
                    data-testid="active-mcp-badge"
                    className="rounded-full bg-cyan-500/20 px-1.5 text-[10px] font-bold text-cyan-300"
                  >
                    {activeMcpToolCount}
                  </span>
                )}
              </button>

              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    clearError();
                    clearTurnCitations();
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
          </>
        )}
      </div>

      <MarketWatchlist visible={activeTab === 'watchlist'} searchNonce={searchNonce} />
      {activeTab === 'playbook' ? (
        <PlaybookManager />
      ) : (
        <div className={activeTab === 'chat' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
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
            userOverlayCount={userOverlayCount}
            onSend={handleSend}
            onStop={() => void stop()}
            onQuickAnalyze={handleQuickAnalyze}
            onReviewDrawings={handleReviewDrawings}
            onMtfDiagnose={handleMtfDiagnose}
          />
        </div>
      )}

      <ByokSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <McpToolboxModal open={mcpModalOpen} onClose={() => setMcpModalOpen(false)} />
    </aside>
  );
}
