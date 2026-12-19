import { z } from 'zod';
import { startCnAShareRelay } from './cnAShareRelay';
import { subscribeCommodityChart } from './spotChartRelay';
import { isLocalMt5Request } from '../adapters/mt5Adapter';
import { startMt5Relay } from './mt5Relay';
import { startCryptoRelay } from './cryptoRelay';
import { startCustomBridgeRelay } from './customRelay';
import { startIndexFuturesRelay } from './indexFuturesRelay';
import { startUsStockRelay } from './usStockRelay';
import type { MarketStreamEvent, UpstreamRelayContext, UpstreamRelayHandle } from './types';
import { MARKETS, PROVIDERS, TIMEFRAMES } from '../../types';

const streamBodySchema = z.object({
  market: z.enum(MARKETS),
  provider: z.enum(PROVIDERS),
  symbol: z.string().min(1).max(20),
  timeframe: z.enum(TIMEFRAMES),
  lastBarTime: z.number().int().positive().optional(),
  feed: z.enum(['iex', 'sip']).optional(),
  customBaseUrl: z.string().max(500).optional(),
  customStreamUrl: z.string().max(500).optional(),
  upstreamOverrideUrl: z.string().max(500).optional(),
});

export type RelayStarter = (ctx: UpstreamRelayContext) => UpstreamRelayHandle;

function defaultRelayStarter(ctx: UpstreamRelayContext): UpstreamRelayHandle {
  const { market, provider } = ctx.params;
  if (market === 'mt5') return startMt5Relay(ctx);
  if (provider === 'custom_http') return startCustomBridgeRelay(ctx);
  if (market === 'crypto') return startCryptoRelay(ctx);
  if (market === 'us_stock') return startUsStockRelay(ctx);
  if (market === 'commodity') return subscribeCommodityChart(ctx);
  if (market === 'index_futures') return startIndexFuturesRelay(ctx);
  return startCnAShareRelay(ctx);
}

/**
 * Core SSE gateway handler (separated from route.ts so Next.js route exports stay clean
 * and unit tests can inject a mock RelayStarter directly).
 */
export async function handleMarketStreamPost(
  req: Request,
  relayStarter: RelayStarter = defaultRelayStarter,
): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = streamBodySchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      {
        error: 'Invalid stream parameters',
        details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      },
      { status: 400 },
    );
  }

  if (parsed.data.market === 'mt5' && !isLocalMt5Request(req)) {
    return Response.json({ error: 'MT5 仅支持本机访问' }, { status: 403 });
  }

  // Keys travel strictly in request headers (never in URL query params, never logged!)
  const apiKey = req.headers.get('x-provider-key')?.trim() || undefined;
  const apiSecret = req.headers.get('x-provider-secret')?.trim() || undefined;
  const realtimeApiKey = req.headers.get('x-realtime-key')?.trim() || undefined;
  const headerFeed = req.headers.get('x-provider-feed')?.trim().toLowerCase();
  const feed: 'iex' | 'sip' | undefined =
    parsed.data.feed ?? (headerFeed === 'sip' ? 'sip' : headerFeed === 'iex' ? 'iex' : undefined);

  const encoder = new TextEncoder();
  const ac = new AbortController();
  let relay: UpstreamRelayHandle | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    ac.abort();
    if (relay) {
      const r = relay;
      relay = null;
      try {
        r.close();
      } catch {
        /* ignore */
      }
    }
  };

  req.signal.addEventListener('abort', cleanup, { once: true });

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const sendRaw = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };

      const emit = (event: MarketStreamEvent) => {
        sendRaw(`data: ${JSON.stringify(event)}\n\n`);
      };

      // 15s SSE comment heartbeat to keep proxies / browsers alive
      heartbeatTimer = setInterval(() => {
        sendRaw(': ping\n\n');
      }, 15_000);

      relay = relayStarter({
        params: {
          ...parsed.data,
          apiKey,
          apiSecret,
          realtimeApiKey,
          feed,
        },
        signal: ac.signal,
        emit,
      });

      if (req.signal.aborted) {
        cleanup();
        try {
          controller.close();
        } catch {
          /* ignore */
        }
      }
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
