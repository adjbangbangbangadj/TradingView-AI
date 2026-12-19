import { redactSecret } from '@/lib/ai/providerConfig';
import { MarketProviderError } from '@/lib/market/adapter';
import { isLocalMt5Request } from '@/lib/market/adapters/mt5Adapter';
import { resolveAdapter } from '@/lib/market/registry';
import { isMarket, isProvider, isSymbol, isTimeframe } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const marketParam = url.searchParams.get('market') ?? 'crypto';
  const providerParam = url.searchParams.get('provider');
  const symbol = url.searchParams.get('symbol');
  const interval = url.searchParams.get('interval');
  const limit = Math.min(marketParam === 'mt5' ? 1500 : 1000,
    Math.max(1, Number(url.searchParams.get('limit') ?? 500) || 500));
  const endTimeRaw = url.searchParams.get('endTime');
  const endTime = endTimeRaw && /^\d+$/.test(endTimeRaw) ? Number(endTimeRaw) : undefined;

  if (!isMarket(marketParam) || !isSymbol(symbol) || !isTimeframe(interval)) {
    return Response.json(
      { code: 'INVALID_SYMBOL', message: '无效的市场、代码或周期参数', provider: providerParam ?? 'binance' },
      { status: 400 },
    );
  }

  const provider = providerParam && isProvider(providerParam) ? providerParam : undefined;
  if (marketParam === 'mt5' && !isLocalMt5Request(req)) {
    return Response.json({ message: 'MT5 仅支持本机访问' }, { status: 403 });
  }
  const adapter = resolveAdapter(marketParam, provider);
  const apiKey = req.headers.get('x-provider-key')?.trim() || undefined;
  const apiSecret = req.headers.get('x-provider-secret')?.trim() || undefined;
  const rawFeed = req.headers.get('x-provider-feed')?.trim().toLowerCase();
  const feed: 'iex' | 'sip' | undefined = rawFeed === 'sip' ? 'sip' : rawFeed === 'iex' ? 'iex' : undefined;
  const customBaseUrl = req.headers.get('x-provider-url')?.trim() || undefined;

  try {
    const candles = await adapter.fetchKlines({
      symbol,
      timeframe: interval,
      limit,
      endTime,
      apiKey,
      apiSecret,
      feed,
      customBaseUrl,
      signal: req.signal,
    });
    return Response.json(candles, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    if (e instanceof MarketProviderError) {
      return Response.json(e.toPayload(apiKey, apiSecret), { status: e.httpStatus });
    }
    const rawMsg = redactSecret(redactSecret((e as Error).message || 'Upstream unreachable', apiKey), apiSecret);
    return Response.json(
      {
        code: 'UPSTREAM_ERROR',
        message: rawMsg,
        provider: adapter.capabilities.providerId,
      },
      { status: 502 },
    );
  }
}
