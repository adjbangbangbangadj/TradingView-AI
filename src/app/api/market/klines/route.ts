import { isSymbol, isTimeframe } from '@/lib/types';
import { parseKlines } from '@/lib/market/binanceRest';

export const dynamic = 'force-dynamic';

const REST_BASE = (process.env.BINANCE_REST_BASE || 'https://data-api.binance.vision').replace(/\/+$/, '');

export async function GET(req: Request) {
  const url = new URL(req.url);
  const symbol = url.searchParams.get('symbol');
  const interval = url.searchParams.get('interval');
  const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit') ?? 500) || 500));
  const endTime = url.searchParams.get('endTime');

  if (!isSymbol(symbol) || !isTimeframe(interval)) {
    return Response.json({ error: 'Invalid symbol or interval' }, { status: 400 });
  }

  const qs = new URLSearchParams({ symbol, interval, limit: String(limit) });
  if (endTime && /^\d+$/.test(endTime)) qs.set('endTime', endTime);

  try {
    const res = await fetch(`${REST_BASE}/api/v3/klines?${qs.toString()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return Response.json({ error: `Upstream ${res.status}` }, { status: 502 });
    }
    return Response.json(parseKlines(await res.json()), { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    return Response.json({ error: `Upstream unreachable: ${(e as Error).message}` }, { status: 502 });
  }
}
