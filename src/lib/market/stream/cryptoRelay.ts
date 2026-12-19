import { okxAdapter } from '../adapters/okxAdapter';
import { binanceAdapter } from '../adapters/binanceAdapter';
import { toOkxChannel, toOkxInstId } from '../catalog';
import { createServerWebSocket, type ServerWebSocketLike } from './wsFactory';
import type { UpstreamRelayContext, UpstreamRelayHandle } from './types';

const BINANCE_WS_BASE = (process.env.BINANCE_WS_BASE || 'wss://data-stream.binance.vision/ws').replace(/\/+$/, '');
// OKX candle channels live on the `business` endpoint; the legacy public:8443
// URL rejects candle subscriptions (code 60018) and port 8443 is being retired.
const OKX_WS_URL = (process.env.OKX_WS_URL || 'wss://ws.okx.com:443/ws/v5/business').trim();
const FAILOVER_TIMEOUT_MS = 3000;
const FIRST_DATA_TIMEOUT_MS = 5000;
const STALE_DATA_TIMEOUT_MS = 8000;
const FALLBACK_POLL_INTERVAL_MS = 750;
const WS_RECONNECT_INTERVAL_MS = 1500;
const KLINE_FALLBACK_AFTER_AGG_SILENCE_MS = 2500;

/** Binance combined-stream frame for fast price ticks + official closed-bar OHLCV. */
export function buildBinanceCombinedStreamUrl(symbol: string, timeframe: string): string {
  const root = BINANCE_WS_BASE.replace(/\/ws\/?$/i, '').replace(/\/stream\/?$/i, '');
  const stream = symbol.toLowerCase();
  return `${root}/stream?streams=${stream}@aggTrade/${stream}@kline_${timeframe}`;
}

export function parseBinanceAggTradePayload(
  raw: unknown,
  symbol: string,
): { price: number; timestamp: number; volume: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as { e?: string; E?: number; T?: number; s?: string; p?: unknown; q?: unknown };
  if (obj.e !== 'aggTrade') return null;
  if (obj.s && obj.s.toUpperCase() !== symbol.toUpperCase()) return null;
  const price = Number(obj.p);
  const volume = Number(obj.q);
  const timestamp = Number(obj.E ?? obj.T);
  if (
    !Number.isFinite(price) ||
    price <= 0 ||
    !Number.isFinite(volume) ||
    volume < 0 ||
    !Number.isFinite(timestamp)
  ) {
    return null;
  }
  return { price, timestamp, volume };
}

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
 * Crypto server-side WS relay supporting Binance WS and OKX WS:
 * - Binance primary combines `aggTrade` (sub-second price ticks) with the K-line stream
 *   (official OHLCV reconciliation on closed bars / quiet feeds).
 * - OKX uses the v5 `business` candle endpoint.
 * - Use same-venue snapshots during slow handshakes and reconnects.
 */
export function startCryptoRelay({ params, signal, emit }: UpstreamRelayContext): UpstreamRelayHandle {
  const sym = params.symbol.toUpperCase();
  const tf = params.timeframe;
  const primary: 'binance' | 'okx' = params.provider === 'okx' ? 'okx' : 'binance';
  const adapter = primary === 'okx' ? okxAdapter : binanceAdapter;

  let closed = false;
  let ws: ServerWebSocketLike | null = null;
  let connectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let watchdogTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let warmup: ReturnType<typeof setTimeout> | undefined;
  let lastSubBarTs: number | null = null;
  let lastSubBarVol = 0;
  let lastValidTickAt = 0;
  let openedAt = 0;
  let announced = false;
  let lastAggTradeAt = 0;
  let pollInFlight = false;
  const isComposite2m = tf === '2m';
  const binanceStreamTf = isComposite2m ? '1m' : tf;
  const useBinanceAggTrade = !params.upstreamOverrideUrl && !isComposite2m;

  const clearWsTimers = () => {
    if (connectTimer) clearTimeout(connectTimer);
    connectTimer = null;
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
    if (watchdogTimer) clearInterval(watchdogTimer);
    watchdogTimer = null;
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
    clearTimeout(warmup);
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  };

  const startFallbackPoll = () => {
    if (pollTimer || closed) return;
    emit({
      type: 'status',
      state: 'fallback_poll',
      provider: primary,
      message: '正在连接 WebSocket，同一交易所快照更新中',
    });
    const poll = async () => {
      if (closed || pollInFlight) return;
      pollInFlight = true;
      try {
        const bars = await adapter.fetchKlines({
          symbol: sym,
          timeframe: tf,
          limit: 2,
          signal,
        });
        const last = bars.at(-1);
        if (last && !closed && pollTimer && !announced) {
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
      } finally {
        pollInFlight = false;
      }
    };
    void poll();
    pollTimer = setInterval(() => void poll(), FALLBACK_POLL_INTERVAL_MS);
  };

  const scheduleRetry = () => {
    if (closed) return;
    dropWs();
    announced = false;
    startFallbackPoll();
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectExchange(primary);
    }, WS_RECONNECT_INTERVAL_MS);
  };

  const connectExchange = (exchange: 'binance' | 'okx') => {
    if (closed) return;
    dropWs();
    lastValidTickAt = 0;
    openedAt = 0;
    announced = false;
    lastAggTradeAt = 0;

    const url =
      params.upstreamOverrideUrl ??
      (exchange === 'binance'
        ? useBinanceAggTrade
          ? buildBinanceCombinedStreamUrl(sym, tf)
          : `${BINANCE_WS_BASE}/${sym.toLowerCase()}@kline_${binanceStreamTf}`
        : OKX_WS_URL);

    let socket: ServerWebSocketLike;
    try {
      socket = createServerWebSocket(url);
    } catch {
      scheduleRetry();
      return;
    }
    ws = socket;

    connectTimer = setTimeout(() => {
      if (ws === socket && !closed) {
        scheduleRetry();
      }
    }, FAILOVER_TIMEOUT_MS);

    const announceConnected = () => {
      if (announced) return;
      announced = true;
      stopPolling();
      emit({ type: 'status', state: 'connected', provider: exchange });
    };

    socket.addEventListener('open', () => {
      if (ws !== socket || closed) return;
      if (connectTimer) clearTimeout(connectTimer);
      connectTimer = null;
      openedAt = Date.now();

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
          scheduleRetry();
          return;
        }
      }

      // A socket that opens but never delivers usable data is not a healthy feed.
      watchdogTimer = setInterval(() => {
        if (ws !== socket || closed) return;
        const reference = lastValidTickAt || openedAt;
        const timeout = lastValidTickAt ? STALE_DATA_TIMEOUT_MS : FIRST_DATA_TIMEOUT_MS;
        if (reference > 0 && Date.now() - reference > timeout) {
          scheduleRetry();
        }
      }, 1000);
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

      if (!parsed || typeof parsed !== 'object') return;
      const frame = parsed as Record<string, unknown>;

      // Support normalized test frames when upstreamOverrideUrl is used
      if (
        params.upstreamOverrideUrl &&
        frame.type === 'tick'
      ) {
        lastValidTickAt = Date.now();
        announceConnected();
        emit(parsed as Parameters<typeof emit>[0]);
        return;
      }

      // Binance combined streams wrap the actual event in `{ stream, data }`.
      const payload =
        typeof frame.stream === 'string' && frame.data && typeof frame.data === 'object'
          ? (frame.data as Record<string, unknown>)
          : frame;

      if (exchange === 'okx' && payload.event === 'error') {
        scheduleRetry();
        return;
      }

      if (exchange === 'binance' && useBinanceAggTrade) {
        if (payload.e === 'aggTrade') {
          const trade = parseBinanceAggTradePayload(payload, sym);
          if (!trade) return;
          lastAggTradeAt = Date.now();
          lastValidTickAt = lastAggTradeAt;
          announceConnected();
          emit({
            type: 'tick',
            market: 'crypto',
            symbol: sym,
            price: trade.price,
            // Bucket on execution time, which can precede dispatch across a minute boundary.
            timestamp: typeof payload.T === 'number' && Number.isFinite(payload.T) ? payload.T : trade.timestamp,
            volume: trade.volume,
            volumeMode: 'tick_delta',
          });
          return;
        }

        const bar = parseBinanceWsPayload(payload, sym);
        if (!bar) return;
        const isClosedBar = Boolean(
          payload.k && typeof payload.k === 'object' && (payload.k as { x?: unknown }).x === true,
        );
        const aggTradeActive =
          lastAggTradeAt > 0 && Date.now() - lastAggTradeAt < KLINE_FALLBACK_AFTER_AGG_SILENCE_MS;
        // While aggTrade is live, only the official closed-bar frame is allowed to
        // reset the aggregator (avoids flicker from older K-line snapshot prices).
        // If aggTrade frames are silent (unsupported feed / quiet symbol), the K-line
        // stream still drives the chart exactly like before.
        if (!isClosedBar && aggTradeActive) return;
        lastValidTickAt = Date.now();
        announceConnected();
        emit({
          type: 'tick',
          market: 'crypto',
          symbol: sym,
          price: bar.price,
          timestamp: bar.timestamp,
          volume: bar.volume,
          volumeMode: 'bar_replace',
          barOpen: bar.barOpen,
          barHigh: bar.barHigh,
          barLow: bar.barLow,
          barTimestamp: bar.barTimestamp,
        });
        return;
      }

      const tick =
        exchange === 'binance'
          ? parseBinanceWsPayload(payload, sym)
          : parseOkxWsPayload(payload);

      if (tick) {
        lastValidTickAt = Date.now();
        announceConnected();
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
      scheduleRetry();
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
  // Do not wait for the WebSocket timeout before requesting a current candle.
  if (!params.upstreamOverrideUrl) warmup = setTimeout(startFallbackPoll, 350);
  connectExchange(primary);

  return { close };
}
