import { fetchEastmoneyPush2Json } from './stream/eastmoneyPush2';

/**
 * Low-latency spot metals quote feed (XAU/USD / XAG/USD).
 *
 * Swissquote's public BBO endpoint carries a real exchange timestamp and refreshes
 * multiple times per second, which is dramatically fresher than the Sina `hf_XAU`
 * quote (typically ~10-15s between updates). Eastmoney push2 snapshots are kept as
 * a free no-key fallback that refreshes about once per second.
 *
 * This module is server-only (called by the `/api/market/stream` relay).
 */

export type SpotMetalSourceId = 'swissquote_spot' | 'eastmoney_spot';

export interface SpotMetalQuote {
  price: number;
  /** Provider event timestamp in epoch milliseconds. */
  timestamp: number;
  priceChangePercent?: number;
  source: SpotMetalSourceId;
}

const SWISSQUOTE_QUOTE_BASE = (
  process.env.SWISSQUOTE_QUOTE_BASE ||
  'https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument'
).replace(/\/+$/, '');

const SWISSQUOTE_PAIRS: Record<string, string> = {
  XAUUSD: 'XAU/USD',
  XAGUSD: 'XAG/USD',
};

const SWISSQUOTE_HEADERS = {
  Accept: 'application/json',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
};

/**
 * Parse Swissquote public-quotes BBO JSON:
 * `[{ topo, ts, spreadProfilePrices: [{ spreadProfile, bid, ask }, ...] }, ...]`
 *
 * Use the newest provider snapshot and the median mid-price across its spread
 * profiles (premium / prime / elite), which removes single-profile outliers and
 * the bid/ask spread effect.
 */
export function parseSwissquoteSpotQuote(raw: unknown, symbol: string): SpotMetalQuote | null {
  if (!Array.isArray(raw)) return null;
  let best: { timestamp: number; mid: number } | null = null;

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as { ts?: unknown; spreadProfilePrices?: unknown };
    const timestamp = Number(row.ts);
    // Public feed uses epoch milliseconds; reject anything that cannot be a modern timestamp.
    if (!Number.isFinite(timestamp) || timestamp < 1_000_000_000_000) continue;
    if (!Array.isArray(row.spreadProfilePrices)) continue;

    const mids: number[] = [];
    for (const profile of row.spreadProfilePrices) {
      if (!profile || typeof profile !== 'object') continue;
      const p = profile as { bid?: unknown; ask?: unknown };
      const bid = Number(p.bid);
      const ask = Number(p.ask);
      if (Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask > 0 && ask >= bid) {
        mids.push((bid + ask) / 2);
      }
    }
    if (mids.length === 0) continue;

    mids.sort((a, b) => a - b);
    const mid =
      mids.length % 2 === 0
        ? (mids[mids.length / 2 - 1]! + mids[mids.length / 2]!) / 2
        : mids[(mids.length - 1) / 2]!;
    if (!best || timestamp > best.timestamp) {
      best = { timestamp, mid };
    }
  }

  if (!best) return null;
  return {
    price: Number(best.mid.toFixed(4)),
    timestamp: best.timestamp,
    source: 'swissquote_spot',
  };
}

export async function fetchSwissquoteSpotQuote(
  symbol: string,
  signal: AbortSignal,
): Promise<SpotMetalQuote | null> {
  const pair = SWISSQUOTE_PAIRS[symbol];
  if (!pair) return null;

  const res = await fetch(`${SWISSQUOTE_QUOTE_BASE}/${pair}`, {
    headers: SWISSQUOTE_HEADERS,
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(4_500)]),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  return parseSwissquoteSpotQuote(await res.json(), symbol);
}

export interface EastmoneySpotRawQuote {
  f43?: unknown;
  f59?: unknown;
  f86?: unknown;
  f170?: unknown;
}

/**
 * Parse Eastmoney push2 `stock/get` data for global commodities:
 * - f43: latest price scaled by 10^f59
 * - f59: decimal precision
 * - f86: quote timestamp (epoch seconds, occasionally milliseconds)
 * - f170: change percent scaled by 100
 */
export function parseEastmoneySpotQuote(raw: unknown): SpotMetalQuote | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = (raw as { data?: EastmoneySpotRawQuote | null }).data;
  if (!data || typeof data !== 'object') return null;

  const f43 = Number(data.f43);
  if (!Number.isFinite(f43) || f43 <= 0) return null;

  const decRaw = data.f59 === undefined || data.f59 === null || data.f59 === '' ? Number.NaN : Number(data.f59);
  const decimals = Number.isFinite(decRaw) && decRaw >= 0 && decRaw <= 6 ? decRaw : 2;
  const f86 = Number(data.f86);
  if (!Number.isFinite(f86) || f86 <= 0) return null;
  const f170 = Number(data.f170);

  return {
    price: Number((f43 / 10 ** decimals).toFixed(6)),
    timestamp: f86 >= 1_000_000_000_000 ? f86 : f86 * 1000,
    ...(Number.isFinite(f170) ? { priceChangePercent: Number((f170 / 100).toFixed(2)) } : {}),
    source: 'eastmoney_spot',
  };
}

const EASTMONEY_HEADERS = {
  'User-Agent': SWISSQUOTE_HEADERS['User-Agent'],
  Referer: 'https://quote.eastmoney.com/',
};

export async function fetchEastmoneySpotQuote(
  secid: string,
  signal: AbortSignal,
): Promise<SpotMetalQuote | null> {
  const path =
    `/api/qt/stock/get?secid=${encodeURIComponent(secid)}` + `&fields=f43,f59,f86,f170&invt=2`;
  const result = await fetchEastmoneyPush2Json(path, {
    signal,
    headers: EASTMONEY_HEADERS,
    timeoutMs: 1200,
    totalTimeoutMs: 3000,
  });
  return result ? parseEastmoneySpotQuote(result.data) : null;
}
