import type { Candle, SymbolId, Timeframe } from '../types';

/** Binance kline row: [openTime, open, high, low, close, volume, closeTime, ...] */
export type BinanceKlineRow = [number, string, string, string, string, string, number, ...unknown[]];

export function parseKlineRow(row: unknown): Candle | null {
  if (!Array.isArray(row) || row.length < 6) return null;
  const c: Candle = {
    timestamp: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
  };
  return Object.values(c).every(Number.isFinite) ? c : null;
}

export function parseKlines(data: unknown): Candle[] {
  if (!Array.isArray(data)) throw new Error('Unexpected klines payload');
  return data.map(parseKlineRow).filter((c): c is Candle => c !== null);
}

/** Client-side: fetch historical klines through our Next.js proxy route. */
export async function fetchKlines(
  symbol: SymbolId,
  timeframe: Timeframe,
  limit = 500,
  signal?: AbortSignal,
): Promise<Candle[]> {
  const qs = new URLSearchParams({ symbol, interval: timeframe, limit: String(limit) });
  const res = await fetch(`/api/market/klines?${qs.toString()}`, { signal, cache: 'no-store' });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`klines ${res.status}: ${text.slice(0, 200)}`);
  }
  return (await res.json()) as Candle[];
}

/** Client-side: fetch 24h price change percent through the proxy. */
export async function fetch24hChangePct(symbol: SymbolId, signal?: AbortSignal): Promise<number | null> {
  try {
    const res = await fetch(`/api/market/ticker?symbol=${symbol}`, { signal, cache: 'no-store' });
    if (!res.ok) return null;
    const j = (await res.json()) as { priceChangePercent?: number };
    return typeof j.priceChangePercent === 'number' ? j.priceChangePercent : null;
  } catch {
    return null;
  }
}
