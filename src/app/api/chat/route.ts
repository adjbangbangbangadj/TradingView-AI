import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type ToolSet,
  type UIMessage,
} from 'ai';
import { z } from 'zod';
import { describeError, providerConfigSchema } from '@/lib/ai/providerConfig';
import { chartTools } from '@/lib/ai/tools';
import { computeRemainingStepBudget } from '@/lib/ai/toolRuntime';
import { McpConnectionManager } from '@/lib/mcp/connection';
import { validateRemoteMcpUrl, validateStdioRequestSecurity } from '@/lib/mcp/guard';
import { collectMcpSecrets, redactMcpSecrets } from '@/lib/mcp/redact';
import { mcpServersPayloadSchema } from '@/lib/mcp/schema';
import { buildMcpToolSet } from '@/lib/mcp/toolSet';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const chatBodySchema = z.object({
  messages: z.array(z.unknown()).min(1),
  profile: providerConfigSchema,
  personaPrompt: z.string().min(1).max(8000),
  playbookContext: z.string().max(12_000).default(''),
  mtfContext: z.string().max(12_000).default(''),
  chartContext: z.string().max(40_000).default(''),
  mcpServers: mcpServersPayloadSchema,
  blockPrivateMcpHosts: z.boolean().optional(),
});

export async function POST(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = chatBodySchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      {
        error: 'Invalid request payload',
        details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      },
      { status: 400 },
    );
  }

  const {
    messages,
    profile,
    personaPrompt,
    playbookContext,
    mtfContext,
    chartContext,
    mcpServers,
    blockPrivateMcpHosts,
  } = parsed.data;

  const activeMcpBundles = mcpServers.filter(
    (b) => b.config.enabled && b.tools.some((t) => t.enabled),
  );

  // Enforce strict security guards on any active MCP servers before touching LLM or transports
  for (const bundle of activeMcpBundles) {
    if (bundle.config.transport === 'stdio') {
      const stdioGuard = validateStdioRequestSecurity(req);
      if (!stdioGuard.ok) {
        return Response.json(
          { error: stdioGuard.message, code: stdioGuard.code },
          { status: stdioGuard.status },
        );
      }
    } else {
      const urlGuard = validateRemoteMcpUrl(bundle.config.url, {
        blockPrivateHosts: blockPrivateMcpHosts,
      });
      if (!urlGuard.ok) {
        return Response.json(
          { error: urlGuard.message, code: urlGuard.code },
          { status: urlGuard.status },
        );
      }
    }
  }

  const trimmedKey = profile.apiKey?.trim() || undefined;
  const mcpSecrets = collectMcpSecrets(mcpServers.map((b) => b.config));
  const safeFormatError = (err: unknown) =>
    redactMcpSecrets(describeError(err, trimmedKey), mcpSecrets);

  const mcpManager = new McpConnectionManager({ signal: req.signal });

  try {
    const provider = createOpenAICompatible({
      name: 'byok',
      baseURL: profile.baseUrl.replace(/\/+$/, ''),
      ...(trimmedKey ? { apiKey: trimmedKey } : {}),
    });

    const { tools: mcpTools, count: mcpToolCount } = buildMcpToolSet(
      activeMcpBundles,
      mcpManager,
    );

    const allTools: ToolSet = {
      ...chartTools,
      ...mcpTools,
    };

    const mcpGuidance =
      mcpToolCount > 0
        ? `外部 MCP 工具说明：当前已挂载 ${mcpToolCount} 个外部 MCP 工具（前缀 mcp__）。你可以先调用外部 MCP 工具获取新闻、财报、宏观或因子数据，再结合盘面数据调用图表画线/指标/回测工具标注关键事件价位或验证策略，严禁捏造未返回的外部信息。`
        : '';

    const instructions = [
      personaPrompt,
      mcpGuidance,
      playbookContext.trim(),
      mtfContext.trim(),
      chartContext.trim(),
    ]
      .filter(Boolean)
      .join('\n\n');

    const uiMessages = messages as UIMessage[];
    const modelMessages = await convertToModelMessages(uiMessages, {
      tools: allTools,
      ignoreIncompleteToolCalls: true,
    });

    const stepBudget = computeRemainingStepBudget(uiMessages, mcpToolCount);

    const result = streamText({
      model: provider.chatModel(profile.modelId),
      instructions,
      messages: modelMessages,
      temperature: profile.temperature,
      tools: allTools,
      stopWhen: isStepCount(stepBudget),
      abortSignal: req.signal,
      onFinish: async () => {
        await mcpManager.closeAll();
      },
      onAbort: async () => {
        await mcpManager.closeAll();
      },
      onError: () => {
        void mcpManager.closeAll();
      },
    });

    const uiStream = toUIMessageStream({
      stream: result.stream,
      tools: allTools,
      originalMessages: uiMessages,
      onError: (err) => safeFormatError(err),
      onFinish: () => {
        void mcpManager.closeAll();
      },
    });

    return createUIMessageStreamResponse({
      stream: uiStream,
      headers: {
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (e) {
    await mcpManager.closeAll();
    return Response.json({ error: safeFormatError(e) }, { status: 502 });
  }
}
