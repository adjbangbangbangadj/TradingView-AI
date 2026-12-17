import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from 'ai';
import { z } from 'zod';
import { describeError, providerConfigSchema } from '@/lib/ai/providerConfig';
import { chartTools } from '@/lib/ai/tools';
import { MAX_TOOL_STEPS } from '@/lib/ai/toolRuntime';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const chatBodySchema = z.object({
  messages: z.array(z.unknown()).min(1),
  profile: providerConfigSchema,
  personaPrompt: z.string().min(1).max(8000),
  playbookContext: z.string().max(12_000).default(''),
  mtfContext: z.string().max(12_000).default(''),
  chartContext: z.string().max(40_000).default(''),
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

  const { messages, profile, personaPrompt, playbookContext, mtfContext, chartContext } = parsed.data;
  const trimmedKey = profile.apiKey?.trim() || undefined;

  try {
    const provider = createOpenAICompatible({
      name: 'byok',
      baseURL: profile.baseUrl.replace(/\/+$/, ''),
      ...(trimmedKey ? { apiKey: trimmedKey } : {}),
    });

    const instructions = [
      personaPrompt,
      playbookContext.trim(),
      mtfContext.trim(),
      chartContext.trim(),
    ]
      .filter(Boolean)
      .join('\n\n');
    const modelMessages = await convertToModelMessages(messages as UIMessage[], {
      tools: chartTools,
      ignoreIncompleteToolCalls: true,
    });

    const result = streamText({
      model: provider.chatModel(profile.modelId),
      instructions,
      messages: modelMessages,
      temperature: profile.temperature,
      tools: chartTools,
      stopWhen: isStepCount(MAX_TOOL_STEPS),
      abortSignal: req.signal,
    });

    const uiStream = toUIMessageStream({
      stream: result.stream,
      tools: chartTools,
      originalMessages: messages as UIMessage[],
      onError: (err) => describeError(err, trimmedKey),
    });

    return createUIMessageStreamResponse({ stream: uiStream });
  } catch (e) {
    return Response.json({ error: describeError(e, trimmedKey) }, { status: 502 });
  }
}
