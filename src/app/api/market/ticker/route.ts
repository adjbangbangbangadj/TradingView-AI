import { isSymbol } from '@/lib/types';

export const dynamic = 'force-dynamic';

const REST_BASE = (process.env.BINANCE_REST_BASE || 'https://data-api.binance.vision').replace(/\/+$/, '');

export async function GET(req: Request) {
  const symbol = new URL(req.url).searchParams.get('symbol');
  if (!isSymbol(symbol)) return Response.json({ error: 'Invalid symbol' }, { status: 400 });
  try {
    const res = await fetch(`${REST_BASE}/api/v3/ticker/24hr?symbol=${symbol}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return Response.json({ error: `Upstream ${res.status}` }, { status: 502 });
    const j = (await res.json()) as { priceChangePercent?: string; lastPrice?: string };
    return Response.json({
      priceChangePercent: Number(j.priceChangePercent),
      lastPrice: Number(j.lastPrice),
    });
  } catch (e) {
    return Response.json({ error: `Upstream unreachable: ${(e as Error).message}` }, { status: 502 });
  }
}
