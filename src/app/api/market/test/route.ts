import { z } from 'zod';
import { redactSecret } from '@/lib/ai/providerConfig';
import { MarketProviderError } from '@/lib/market/adapter';
import { isLocalMt5Request } from '@/lib/market/adapters/mt5Adapter';
import { resolveAdapter } from '@/lib/market/registry';
import { MARKETS, PROVIDERS } from '@/lib/types';

export const dynamic = 'force-dynamic';

const testBodySchema = z.object({
  market: z.enum(MARKETS),
  provider: z.enum(PROVIDERS),
  symbol: z.string().min(1).max(20),
  apiKey: z.string().max(500).optional(),
  apiSecret: z.string().max(500).optional(),
  feed: z.enum(['iex', 'sip']).optional(),
  customBaseUrl: z.string().max(500).optional(),
});

export async function POST(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, latencyMs: 0, provider: 'binance', error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = testBodySchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      {
        ok: false,
        latencyMs: 0,
        provider: 'binance',
        error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      },
      { status: 400 },
    );
  }

  const { market, provider, symbol, apiKey, apiSecret, feed, customBaseUrl } = parsed.data;
  const trimmedKey = apiKey?.trim() || undefined;
  const trimmedSecret = apiSecret?.trim() || undefined;
  if (market === 'mt5' && !isLocalMt5Request(req)) {
    return Response.json({ message: 'MT5 仅支持本机访问' }, { status: 403 });
  }
  const adapter = resolveAdapter(market, provider);
  const started = Date.now();

  try {
    if (adapter.capabilities.providerId === 'finnhub') {
      const quote = await adapter.fetchTicker({
        symbol,
        apiKey: trimmedKey,
        signal: AbortSignal.timeout(12_000),
      });
      return Response.json({
        ok: true,
        latencyMs: Date.now() - started,
        provider: 'finnhub',
        barCount: 1,
        lastPrice: quote.lastPrice,
      });
    }

    const candles = await adapter.fetchKlines({
      symbol,
      timeframe: '1d',
      limit: 10,
      apiKey: trimmedKey,
      apiSecret: trimmedSecret,
      feed,
      customBaseUrl: customBaseUrl?.trim() || undefined,
      signal: AbortSignal.timeout(12_000),
    });
    return Response.json({
      ok: true,
      latencyMs: Date.now() - started,
      provider: adapter.capabilities.providerId,
      barCount: candles.length,
      lastPrice: candles.at(-1)?.close,
    });
  } catch (e) {
    const msg =
      e instanceof MarketProviderError
        ? e.toPayload(trimmedKey, trimmedSecret).message
        : redactSecret(redactSecret((e as Error).message, trimmedKey), trimmedSecret);
    return Response.json({
      ok: false,
      latencyMs: Date.now() - started,
      provider: adapter.capabilities.providerId,
      error: msg,
    });
  }
}
