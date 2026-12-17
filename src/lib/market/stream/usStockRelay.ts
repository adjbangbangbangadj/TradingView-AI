import { alpacaAdapter } from '../adapters/alpacaAdapter';
import { finnhubAdapter } from '../adapters/finnhubAdapter';
import { polygonAdapter } from '../adapters/polygonAdapter';
import { yahooAdapter } from '../adapters/yahooAdapter';
import { parseAlpacaFrames, parseFinnhubTrades } from '../usStockWs';
import { getMarketSession } from './sessions';
import { createServerWebSocket, type ServerWebSocketLike } from './wsFactory';
import type { UpstreamRelayContext, UpstreamRelayHandle } from './types';

const FINNHUB_WS_BASE = 'wss://ws.finnhub.io';
const ALPACA_IEX_WS = 'wss://stream.data.alpaca.markets/v2/iex';

/**
 * Server-side US Stock real-time relay:
 * - Finnhub WS (free BYOD key, server-side connection, zero key leakage)
 * - Alpaca IEX WS (free BYOD key+secret, server-side connection)
 * - Fallback: session-aware lightweight quote polling every 4s during US regular/extended hours,
 *   and quiet `market_closed` outside trading hours.
 */
export function startUsStockRelay({ params, signal, emit }: UpstreamRelayContext): UpstreamRelayHandle {
  const sym = params.symbol.toUpperCase();
  const provider = params.provider;
  const apiKey = params.apiKey?.trim();
  const apiSecret = params.apiSecret?.trim();

  let closed = false;
  let ws: ServerWebSocketLike | null = null;
  let connectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let sessionTimer: ReturnType<typeof setInterval> | null = null;
  let authFailed = false;

  const dropWs = () => {
    if (connectTimer) clearTimeout(connectTimer);
    connectTimer = null;
    if (!ws) return;
    const old = ws;
    ws = null;
    try {
      if (provider === 'finnhub' && old.readyState === 1) {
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

  const stopPolling = () => {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  };

  const pollQuoteOnce = async () => {
    if (closed) return;
    try {
      const snap =
        provider === 'finnhub' && apiKey
          ? await finnhubAdapter.fetchTicker({ symbol: sym, apiKey, signal })
          : provider === 'alpaca' && apiKey && apiSecret
            ? await alpacaAdapter.fetchTicker({ symbol: sym, apiKey, apiSecret, signal })
            : provider === 'polygon' && apiKey
              ? await polygonAdapter.fetchTicker({ symbol: sym, apiKey, signal })
              : await yahooAdapter.fetchTicker({ symbol: sym, signal });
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
    }
  };

  const startQuotePolling = (message?: string) => {
    if (pollTimer || closed) return;
    emit({
      type: 'status',
      state: 'fallback_poll',
      provider,
      message: message ?? '盘中轻量快照 (4s)',
    });
    void pollQuoteOnce();
    pollTimer = setInterval(() => void pollQuoteOnce(), 4000);
  };

  const connectWs = () => {
    if (closed || authFailed) return;
    if (!apiKey || (provider !== 'finnhub' && provider !== 'alpaca')) {
      startQuotePolling();
      return;
    }

    dropWs();
    const url =
      params.upstreamOverrideUrl ??
      (provider === 'finnhub'
        ? `${FINNHUB_WS_BASE}?token=${encodeURIComponent(apiKey)}`
        : ALPACA_IEX_WS);

    let socket: ServerWebSocketLike;
    try {
      socket = createServerWebSocket(url);
    } catch {
      startQuotePolling('WS 连接受阻，已降级 4s 快照');
      return;
    }
    ws = socket;

    connectTimer = setTimeout(() => {
      if (ws === socket && !closed) {
        dropWs();
        startQuotePolling('WS 连接超时，已降级 4s 快照');
      }
    }, 6000);

    socket.addEventListener('open', () => {
      if (ws !== socket || closed) return;
      if (connectTimer) clearTimeout(connectTimer);
      connectTimer = null;
      stopPolling();

      if (provider === 'finnhub') {
        socket.send(JSON.stringify({ type: 'subscribe', symbol: sym }));
        emit({ type: 'status', state: 'connected', provider: 'finnhub' });
      } else {
        socket.send(JSON.stringify({ action: 'auth', key: apiKey, secret: apiSecret ?? '' }));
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

      if (provider === 'finnhub') {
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
          emit({ type: 'status', state: 'fallback_poll', provider: 'alpaca', message: res.authError });
          return;
        }
        if (res.authenticated) {
          emit({ type: 'status', state: 'connected', provider: 'alpaca' });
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
      startQuotePolling('WS 断开，已降级快照并尝试重连');
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (getMarketSession('us_stock') !== 'closed' || params.upstreamOverrideUrl) {
          connectWs();
        }
      }, 6000);
    });
  };

  const evaluateSession = () => {
    if (closed) return;
    const session = params.upstreamOverrideUrl ? 'open' : getMarketSession('us_stock');
    if (session === 'closed') {
      dropWs();
      stopPolling();
      emit({
        type: 'status',
        state: 'market_closed',
        provider,
        message: '美股休市（盘中/盘前盘后自动恢复）',
      });
      return;
    }

    if ((provider === 'finnhub' && apiKey) || (provider === 'alpaca' && apiKey && apiSecret)) {
      if (!ws && !authFailed) connectWs();
    } else {
      startQuotePolling(session === 'extended' ? '美股盘前/盘后快照 (4s)' : '美股盘中快照 (4s)');
    }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    dropWs();
    stopPolling();
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    if (sessionTimer) clearInterval(sessionTimer);
    sessionTimer = null;
  };

  signal.addEventListener('abort', close, { once: true });
  evaluateSession();
  sessionTimer = setInterval(evaluateSession, 60_000);

  return { close };
}
