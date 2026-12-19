import { redactSecret } from '../../ai/providerConfig';
import { alpacaAdapter, normalizeAlpacaFeed } from '../adapters/alpacaAdapter';
import { eastmoneyUsAdapter, parseEastmoneyUsQuote } from '../adapters/eastmoneyUsAdapter';
import { finnhubAdapter } from '../adapters/finnhubAdapter';
import { polygonAdapter } from '../adapters/polygonAdapter';
import { yahooAdapter } from '../adapters/yahooAdapter';
import { resolveEastmoneyUsSecid } from '../eastmoneyUsSecid';
import { parseAlpacaFrames, parseFinnhubTrades } from '../usStockWs';
import { parseEastmoneyPushData } from './cnAShareRelay';
import { fetchEastmoneyPush2Json, openEastmoneyPush2Stream } from './eastmoneyPush2';
import { getMarketSession } from './sessions';
import { createServerWebSocket, type ServerWebSocketLike } from './wsFactory';
import type { UpstreamRelayContext, UpstreamRelayHandle } from './types';

const FINNHUB_WS_BASE = 'wss://ws.finnhub.io';
const EM_UT = 'fa5fd1943c7b386f172d6893dbfba10b';
const EM_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://quote.eastmoney.com/',
  Accept: 'text/event-stream, application/json',
};

function sanitizeMsg(msg: string, ...secrets: Array<string | undefined>): string {
  let out = msg;
  for (const s of secrets) {
    if (s) out = redactSecret(out, s);
  }
  return out;
}

/**
 * Server-side US Stock real-time relay:
 * 1. `provider === 'alpaca'` -> Alpaca Markets WS (`wss://stream.data.alpaca.markets/v2/{feed}`),
 *    strictly closing old WS on `abort` (Basic tier = 1 concurrent WS) and redacting Key+Secret.
 * 2. `provider` is `eastmoney_us`/`polygon`/`yahoo` + Finnhub key (`realtimeApiKey` or `provider === 'finnhub'`) ->
 *    Finnhub Free WS (`tick_delta`).
 * 3. Default (zero-key domestic direct) -> mirror-aware Eastmoney US snapshot polling
 *    (~0.3s gap; much fresher than the ~6s SSE snapshots), with dynamic `f59` scaling,
 *    cached precision and `day_cumulative` volume. SSE remains only for explicit
 *    `upstreamOverrideUrl` validation.
 * 4. Outside US trading hours (regular/extended) -> quiet `market_closed` (re-checks every 60s).
 */
export function startUsStockRelay({ params, signal, emit }: UpstreamRelayContext): UpstreamRelayHandle {
  const sym = params.symbol.toUpperCase();
  const provider = params.provider;
  const apiKey = params.apiKey?.trim();
  const apiSecret = params.apiSecret?.trim();
  const realtimeApiKey = params.realtimeApiKey?.trim();
  const feed = normalizeAlpacaFeed(params.feed);

  const useAlpacaWs = provider === 'alpaca' && Boolean(apiKey && apiSecret);
  const finnhubKey = provider === 'finnhub' ? apiKey : !useAlpacaWs ? realtimeApiKey : undefined;
  const useFinnhubWs = Boolean(finnhubKey);

  let closed = false;
  let ws: ServerWebSocketLike | null = null;
  let sseAbort: AbortController | null = null;
  let connectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let sessionTimer: ReturnType<typeof setInterval> | null = null;
  let authFailed = false;
  let cachedDecimals = 3;
  let lastDayVol: number | undefined;
  let resolvedSecid: string | null = null;
  let pollInFlight = false;

  const dropWs = () => {
    if (connectTimer) clearTimeout(connectTimer);
    connectTimer = null;
    if (!ws) return;
    const old = ws;
    ws = null;
    try {
      if (useFinnhubWs && old.readyState === 1) {
        old.send(JSON.stringify({ type: 'unsubscribe', symbol: sym }));
      }
    } catch {
      /* ignore */
    }
    try {
      old.close();
    } catch {
      /* ignore */
    }
  };

  const stopSse = () => {
    sseAbort?.abort();
    sseAbort = null;
  };

  const stopPolling = () => {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  };

  const emitEastmoneyTick = (price: number, dayVol?: number, pct?: number) => {
    if (dayVol !== undefined) lastDayVol = dayVol;
    emit({
      type: 'tick',
      market: 'us_stock',
      symbol: sym,
      price,
      timestamp: Date.now(),
      volume: dayVol ?? lastDayVol,
      volumeMode: 'day_cumulative',
      ...(pct !== undefined ? { priceChangePercent: pct } : {}),
    });
  };

  const ensureSecid = async (): Promise<string | null> => {
    if (resolvedSecid) return resolvedSecid;
    try {
      const r = await resolveEastmoneyUsSecid(sym, signal);
      resolvedSecid = r.secid;
      return resolvedSecid;
    } catch {
      return null;
    }
  };

  const pollQuoteOnce = async () => {
    if (closed || pollInFlight) return;
    pollInFlight = true;
    try {
      if (provider === 'eastmoney_us' || (!useAlpacaWs && !useFinnhubWs && provider !== 'polygon' && provider !== 'yahoo')) {
        const secid = await ensureSecid();
        if (secid && !closed) {
          const path =
            `/api/qt/stock/get?fields=f43,f47,f58,f59,f60,f170&secid=${encodeURIComponent(secid)}` +
            `&ut=${EM_UT}&invt=2`;
          const result = await fetchEastmoneyPush2Json(path, {
            signal,
            headers: EM_HEADERS,
            timeoutMs: 550,
            totalTimeoutMs: 2200,
          });
          if (result && !closed) {
            const q = parseEastmoneyUsQuote(result.data as Parameters<typeof parseEastmoneyUsQuote>[0], cachedDecimals);
            if (q) {
              cachedDecimals = q.decimals;
              emitEastmoneyTick(q.price, q.dayVolume, q.priceChangePercent ?? undefined);
              return;
            }
          }
        }
      }

      const snap =
        useAlpacaWs
          ? await alpacaAdapter.fetchTicker({
              symbol: sym,
              apiKey,
              apiSecret,
              feed,
              customBaseUrl: params.customBaseUrl,
              signal,
            })
          : useFinnhubWs && finnhubKey
            ? await finnhubAdapter.fetchTicker({ symbol: sym, apiKey: finnhubKey, signal })
            : provider === 'polygon' && apiKey
              ? await polygonAdapter.fetchTicker({ symbol: sym, apiKey, signal })
              : provider === 'yahoo'
                ? await yahooAdapter.fetchTicker({ symbol: sym, signal })
                : await eastmoneyUsAdapter.fetchTicker({ symbol: sym, signal });

      if (!closed && Number.isFinite(snap.lastPrice) && snap.lastPrice > 0) {
        emit({
          type: 'tick',
          market: 'us_stock',
          symbol: sym,
          price: snap.lastPrice,
          timestamp: Date.now(),
          volume: 0,
          volumeMode: 'tick_delta',
          ...(snap.priceChangePercent !== null ? { priceChangePercent: snap.priceChangePercent } : {}),
        });
      }
    } catch {
      /* keep polling quietly */
    } finally {
      pollInFlight = false;
    }
  };

  const startQuotePolling = (message?: string, intervalMs = 800) => {
    if (pollTimer || closed) return;
    emit({
      type: 'status',
      state: 'fallback_poll',
      provider: provider === 'eastmoney_us' ? 'eastmoney_us' : provider,
      message: message ?? `美股盘中快照 (${Math.round(intervalMs / 1000)}s)`,
    });
    void pollQuoteOnce();
    pollTimer = setInterval(() => void pollQuoteOnce(), intervalMs);
  };

  const connectEastmoneyUsSse = async () => {
    if (closed) return;
    stopSse();
    const ac = new AbortController();
    sseAbort = ac;

    let path = '';
    if (!params.upstreamOverrideUrl) {
      const secid = await ensureSecid();
      if (!secid || closed || ac.signal.aborted) {
        startQuotePolling('美股盘中快照', 800);
        return;
      }
      path =
        `/api/qt/stock/sse?fields=f43,f47,f59,f170&secid=${encodeURIComponent(secid)}` +
        `&ut=${EM_UT}&invt=2`;
    }

    try {
      const streamSignal = AbortSignal.any([signal, ac.signal]);
      let res: Response;
      if (params.upstreamOverrideUrl) {
        res = await fetch(params.upstreamOverrideUrl, {
          headers: EM_HEADERS,
          cache: 'no-store',
          signal: streamSignal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`Eastmoney US SSE HTTP ${res.status}`);
        }
      } else {
        const opened = await openEastmoneyPush2Stream(path, {
          signal: streamSignal,
          headers: EM_HEADERS,
          connectTimeoutMs: 2500,
        });
        if (!opened) throw new Error('Eastmoney US SSE unreachable on all mirrors');
        res = opened.res;
      }
      stopPolling();
      emit({ type: 'status', state: 'connected', provider: 'eastmoney_us_sse', message: '东方财富美股 SSE 实时' });

      if (!res.body) throw new Error('Eastmoney US SSE response has no body');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';

      while (!closed && !ac.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;
          try {
            const parsed = JSON.parse(jsonStr) as Record<string, unknown>;
            if (params.upstreamOverrideUrl && parsed.type === 'tick') {
              emit(parsed as unknown as Parameters<typeof emit>[0]);
              continue;
            }
            const q = parseEastmoneyPushData(parsed, cachedDecimals);
            if (q) {
              if (typeof q.decimals === 'number') cachedDecimals = q.decimals;
              emitEastmoneyTick(q.price, q.dayVolume, q.priceChangePercent);
            }
          } catch {
            /* skip malformed SSE frame */
          }
        }
      }
    } catch {
      /* fall through to fallback polling + retry */
    }

    if (closed || signal.aborted) return;
    startQuotePolling('东财美股 SSE 重连中，已切换快照轮询', 800);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!closed && getMarketSession('us_stock') !== 'closed') {
        void connectEastmoneyUsSse();
      }
    }, 15_000);
  };

  const connectWs = () => {
    if (closed || authFailed) return;

    // Default US stock zero-key path: mirror-aware fast snapshot polling.
    if (!useAlpacaWs && !useFinnhubWs) {
      if (params.upstreamOverrideUrl) {
        void connectEastmoneyUsSse();
      } else if (provider === 'eastmoney_us') {
        // The SSE endpoint only pushes US stock snapshots every ~6s, while the
        // quote snapshot itself refreshes ~twice per second. Poll the snapshot
        // directly so the default zero-key US feed is roughly 10x fresher.
        startQuotePolling('美股盘中快照（约 0.3s 刷新）', 300);
      } else {
        startQuotePolling('美股盘中轻量快照 (4s)', 4000);
      }
      return;
    }

    dropWs();
    const url =
      params.upstreamOverrideUrl ??
      (useAlpacaWs
        ? `wss://stream.data.alpaca.markets/v2/${feed}`
        : `${FINNHUB_WS_BASE}?token=${encodeURIComponent(finnhubKey!)}`);

    let socket: ServerWebSocketLike;
    try {
      socket = createServerWebSocket(url);
    } catch {
      startQuotePolling('WS 连接受阻，已降级快照轮询', 3000);
      return;
    }
    ws = socket;

    connectTimer = setTimeout(() => {
      if (ws === socket && !closed) {
        dropWs();
        startQuotePolling('WS 连接超时，已降级快照轮询', 3000);
      }
    }, 6000);

    socket.addEventListener('open', () => {
      if (ws !== socket || closed) return;
      if (connectTimer) clearTimeout(connectTimer);
      connectTimer = null;
      stopPolling();

      if (useFinnhubWs) {
        socket.send(JSON.stringify({ type: 'subscribe', symbol: sym }));
        emit({ type: 'status', state: 'connected', provider: 'finnhub' });
      } else {
        socket.send(JSON.stringify({ action: 'auth', key: apiKey!, secret: apiSecret! }));
      }
    });

    socket.addEventListener('message', (ev) => {
      if (ws !== socket || closed) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(ev.data ?? ''));
      } catch {
        return;
      }

      if (useFinnhubWs) {
        for (const t of parseFinnhubTrades(parsed, sym)) {
          emit({
            type: 'tick',
            market: 'us_stock',
            symbol: sym,
            price: t.price,
            timestamp: t.timestamp,
            volume: t.volume,
            volumeMode: 'tick_delta',
          });
        }
      } else {
        const res = parseAlpacaFrames(parsed, sym);
        if (res.authError) {
          authFailed = true;
          dropWs();
          emit({
            type: 'status',
            state: 'fallback_poll',
            provider: 'alpaca',
            message: sanitizeMsg(res.authError, apiKey, apiSecret),
          });
          return;
        }
        if (res.authenticated) {
          emit({
            type: 'status',
            state: 'connected',
            provider: 'alpaca',
            message: `Alpaca ${feed.toUpperCase()} 实时 WS`,
          });
          try {
            socket.send(JSON.stringify({ action: 'subscribe', trades: [sym] }));
          } catch {
            /* ignore */
          }
        }
        for (const t of res.ticks) {
          emit({
            type: 'tick',
            market: 'us_stock',
            symbol: sym,
            price: t.price,
            timestamp: t.timestamp,
            volume: t.volume,
            volumeMode: 'tick_delta',
          });
        }
      }
    });

    socket.addEventListener('error', () => {
      /* close follows */
    });

    socket.addEventListener('close', () => {
      if (ws !== socket || closed || authFailed) return;
      dropWs();
      startQuotePolling('WS 已断开，重连中', 3000);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (!closed && getMarketSession('us_stock') !== 'closed') {
          connectWs();
        }
      }, 6000);
    });
  };

  const evaluateSession = () => {
    if (closed) return;
    if (params.upstreamOverrideUrl) {
      connectWs();
      return;
    }
    const session = getMarketSession('us_stock');
    if (session === 'closed') {
      dropWs();
      stopSse();
      stopPolling();
      emit({
        type: 'status',
        state: 'market_closed',
        provider,
        message: '美股休市中（盘前 04:00 / 常规 09:30–16:00 / 盘后至 20:00 美东）',
      });
      return;
    }
    if (!ws && !sseAbort && !pollTimer) {
      connectWs();
    }
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    dropWs();
    stopSse();
    stopPolling();
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    if (sessionTimer) clearInterval(sessionTimer);
    sessionTimer = null;
  };

  signal.addEventListener('abort', cleanup, { once: true });

  evaluateSession();
  if (!params.upstreamOverrideUrl) {
    sessionTimer = setInterval(evaluateSession, 60_000);
  }

  return { close: cleanup };
}
