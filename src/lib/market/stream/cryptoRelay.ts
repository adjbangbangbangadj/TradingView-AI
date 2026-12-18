import { binanceAdapter } from '../adapters/binanceAdapter';
import { toOkxChannel, toOkxInstId } from '../catalog';
import { createServerWebSocket, type ServerWebSocketLike } from './wsFactory';
import type { UpstreamRelayContext, UpstreamRelayHandle } from './types';

const BINANCE_WS_BASE = (process.env.BINANCE_WS_BASE || 'wss://data-stream.binance.vision/ws').replace(/\/+$/, '');
const OKX_WS_URL = (process.env.OKX_WS_URL || 'wss://ws.okx.com:8443/ws/v5/public').trim();
const FAILOVER_TIMEOUT_MS = 5000;

export function parseBinanceWsPayload(
  raw: unknown,
  symbol: string,
): {
  price: number;
  timestamp: number;
  volume: number;
  barOpen: number;
  barHigh: number;
  barLow: number;
  barTimestamp: number;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as { E?: number; k?: Record<string, unknown>; s?: string };
  const k = obj.k;
  if (!k) return null;
  if (obj.s && obj.s.toUpperCase() !== symbol.toUpperCase()) return null;
  const barTimestamp = Number(k.t);
  const barOpen = Number(k.o);
  const barHigh = Number(k.h);
  const barLow = Number(k.l);
  const price = Number(k.c);
  const volume = Number(k.v);
  const timestamp = Number(obj.E ?? Date.now());
  if (![barTimestamp, barOpen, barHigh, barLow, price, volume, timestamp].every(Number.isFinite)) {
    return null;
  }
  return { price, timestamp, volume, barOpen, barHigh, barLow, barTimestamp };
}

export function parseOkxWsPayload(
  raw: unknown,
): {
  price: number;
  timestamp: number;
  volume: number;
  barOpen: number;
  barHigh: number;
  barLow: number;
  barTimestamp: number;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as { arg?: { channel?: string }; data?: unknown[] };
  if (!Array.isArray(obj.data) || obj.data.length === 0) return null;
  const row = obj.data[0];

  // OKX candle channel: [ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm]
  if (Array.isArray(row) && row.length >= 6) {
    const barTimestamp = Number(row[0]);
    const barOpen = Number(row[1]);
    const barHigh = Number(row[2]);
    const barLow = Number(row[3]);
    const price = Number(row[4]);
    const volume = Number(row[5]);
    if (![barTimestamp, barOpen, barHigh, barLow, price, volume].every(Number.isFinite)) {
      return null;
    }
    return { price, timestamp: Date.now(), volume, barOpen, barHigh, barLow, barTimestamp };
  }
  return null;
}

/**
 * Crypto server-side WS relay supporting Binance WS and OKX WS with automatic 5s failover
 * and REST fallback polling if both upstream WebSockets are temporarily unreachable.
 */
export function startCryptoRelay({ params, signal, emit }: UpstreamRelayContext): UpstreamRelayHandle {
  const sym = params.symbol.toUpperCase();
  const tf = params.timeframe;
  const primary: 'binance' | 'okx' = params.provider === 'okx' ? 'okx' : 'binance';
  const secondary: 'binance' | 'okx' = primary === 'binance' ? 'okx' : 'binance';

  let closed = false;
  let ws: ServerWebSocketLike | null = null;
  let connectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let currentExchange: 'binance' | 'okx' = primary;
  let consecutiveFailures = 0;
  let lastSubBarTs: number | null = null;
  let lastSubBarVol = 0;
  const isComposite2m = tf === '2m';
  const binanceStreamTf = isComposite2m ? '1m' : tf;

  const clearWsTimers = () => {
    if (connectTimer) clearTimeout(connectTimer);
    connectTimer = null;
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
  };

  const dropWs = () => {
    clearWsTimers();
    if (!ws) return;
    const old = ws;
    ws = null;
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

  const startFallbackPoll = () => {
    if (pollTimer || closed) return;
    emit({
      type: 'status',
      state: 'fallback_poll',
      provider: 'binance',
      message: 'WS 重连中，已切换 3s 快照轮询',
    });
    const poll = async () => {
      if (closed) return;
      try {
        const bars = await binanceAdapter.fetchKlines({
          symbol: sym,
          timeframe: tf,
          limit: 2,
          signal,
        });
        const last = bars.at(-1);
        if (last && !closed) {
          emit({
            type: 'tick',
            market: 'crypto',
            symbol: sym,
            price: last.close,
            timestamp: Date.now(),
            volume: last.volume,
            volumeMode: 'bar_replace',
            barOpen: last.open,
            barHigh: last.high,
            barLow: last.low,
            barTimestamp: last.timestamp,
          });
        }
      } catch {
        /* keep retrying */
      }
    };
    void poll();
    pollTimer = setInterval(() => void poll(), 3000);
  };

  const scheduleFailoverOrRetry = () => {
    if (closed) return;
    dropWs();
    consecutiveFailures += 1;

    // Immediate failover from primary -> secondary on first failure (within 5s)
    if (consecutiveFailures === 1 && !params.upstreamOverrideUrl) {
      currentExchange = secondary;
      emit({
        type: 'status',
        state: 'reconnecting',
        provider: currentExchange,
        message: `${primary.toUpperCase()} 不可达，自动故障转移至 ${secondary.toUpperCase()}`,
      });
      connectExchange(currentExchange);
      return;
    }

    // Both exchanges failed once -> start REST fallback while retrying WS every 5s
    startFallbackPoll();
    currentExchange = currentExchange === primary ? secondary : primary;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectExchange(currentExchange);
    }, 5000);
  };

  const connectExchange = (exchange: 'binance' | 'okx') => {
    if (closed) return;
    dropWs();

    const url =
      params.upstreamOverrideUrl ??
      (exchange === 'binance'
        ? `${BINANCE_WS_BASE}/${sym.toLowerCase()}@kline_${binanceStreamTf}`
        : OKX_WS_URL);

    let socket: ServerWebSocketLike;
    try {
      socket = createServerWebSocket(url);
    } catch {
      scheduleFailoverOrRetry();
      return;
    }
    ws = socket;

    connectTimer = setTimeout(() => {
      if (ws === socket && !closed) {
        scheduleFailoverOrRetry();
      }
    }, FAILOVER_TIMEOUT_MS);

    socket.addEventListener('open', () => {
      if (ws !== socket || closed) return;
      if (connectTimer) clearTimeout(connectTimer);
      connectTimer = null;
      consecutiveFailures = 0;
      stopPolling();

      if (exchange === 'okx' && !params.upstreamOverrideUrl) {
        try {
          socket.send(
            JSON.stringify({
              op: 'subscribe',
              args: [{ channel: toOkxChannel(tf), instId: toOkxInstId(sym) }],
            }),
          );
          pingTimer = setInterval(() => {
            try {
              socket.send('ping');
            } catch {
              /* ignore */
            }
          }, 20_000);
        } catch {
          scheduleFailoverOrRetry();
          return;
        }
      }

      emit({
        type: 'status',
        state: 'connected',
        provider: exchange,
      });
    });

    socket.addEventListener('message', (ev) => {
      if (ws !== socket || closed) return;
      const text = String(ev.data ?? '');
      if (text === 'pong') return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return;
      }

      // Support normalized test frames when upstreamOverrideUrl is used
      if (
        params.upstreamOverrideUrl &&
        parsed &&
        typeof parsed === 'object' &&
        (parsed as { type?: string }).type === 'tick'
      ) {
        emit(parsed as Parameters<typeof emit>[0]);
        return;
      }

      const tick =
        exchange === 'binance'
          ? parseBinanceWsPayload(parsed, sym)
          : parseOkxWsPayload(parsed);

      if (tick) {
        if (isComposite2m) {
          const volDelta =
            lastSubBarTs === tick.barTimestamp
              ? Math.max(0, tick.volume - lastSubBarVol)
              : tick.volume;
          lastSubBarTs = tick.barTimestamp;
          lastSubBarVol = tick.volume;
          emit({
            type: 'tick',
            market: 'crypto',
            symbol: sym,
            price: tick.price,
            timestamp: tick.timestamp,
            volume: volDelta,
            volumeMode: 'tick_delta',
          });
        } else {
          emit({
            type: 'tick',
            market: 'crypto',
            symbol: sym,
            price: tick.price,
            timestamp: tick.timestamp,
            volume: tick.volume,
            volumeMode: 'bar_replace',
            barOpen: tick.barOpen,
            barHigh: tick.barHigh,
            barLow: tick.barLow,
            barTimestamp: tick.barTimestamp,
          });
        }
      }
    });

    socket.addEventListener('error', () => {
      /* close follows */
    });

    socket.addEventListener('close', () => {
      if (ws !== socket || closed) return;
      scheduleFailoverOrRetry();
    });
  };

  const close = () => {
    if (closed) return;
    closed = true;
    dropWs();
    stopPolling();
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
  };

  signal.addEventListener('abort', close, { once: true });
  connectExchange(primary);

  return { close };
}
