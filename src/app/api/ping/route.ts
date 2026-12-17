import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText } from 'ai';
import { z } from 'zod';
import { describeError, providerConfigSchema } from '@/lib/ai/providerConfig';

export const dynamic = 'force-dynamic';

const pingBodySchema = z.object({
  profile: providerConfigSchema,
});

export async function POST(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, latencyMs: 0, error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = pingBodySchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      {
        ok: false,
        latencyMs: 0,
        error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      },
      { status: 400 },
    );
  }

  const { profile } = parsed.data;
  const trimmedKey = profile.apiKey?.trim() || undefined;
  const started = Date.now();

  try {
    const provider = createOpenAICompatible({
      name: 'byok-ping',
      baseURL: profile.baseUrl.replace(/\/+$/, ''),
      ...(trimmedKey ? { apiKey: trimmedKey } : {}),
    });

    const res = await generateText({
      model: provider.chatModel(profile.modelId),
      prompt: 'Reply with OK',
      maxOutputTokens: 8,
      temperature: 0,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(15_000),
    });

    return Response.json({
      ok: true,
      latencyMs: Date.now() - started,
      model: profile.modelId,
      reply: res.text.trim().slice(0, 40),
    });
  } catch (e) {
    return Response.json(
      {
        ok: false,
        latencyMs: Date.now() - started,
        error: describeError(e, trimmedKey),
      },
      { status: 200 },
    );
  }
}
