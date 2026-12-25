import { binanceAdapter } from '../adapters/binanceAdapter';
import { okxAdapter } from '../adapters/okxAdapter';
import { toOkxChannel, toOkxInstId } from '../catalog';
import {
  getPreferredCryptoVenue,
  getSharedCryptoWsPool,
  invalidatePreferredCryptoVenue,
  recordPreferredCryptoVenue,
  type CryptoVenue,
  type PoolSubscriptionHandle,
} from './cryptoWsPool';
import { createServerWebSocket, type ServerWebSocketLike } from './wsFactory';
import type { UpstreamRelayContext, UpstreamRelayHandle } from './types';

const BINANCE_WS_BASE = (process.env.BINANCE_WS_BASE || 'wss://data-stream.binance.vision/ws').replace(/\/+$/, '');
const OKX_WS_URL = (process.env.OKX_WS_URL || 'wss://ws.okx.com:443/ws/v5/business').trim();
export const NO_TICK_FIRST_DATA_TIMEOUT_MS = 4500;
export const NO_TICK_SILENCE_WATCHDOG_MS = 6000;
const FAILOVER_TIMEOUT_MS = 2500;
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
 * Low-latency Crypto server-side WS relay:
 * - Default (`provider === 'binance'`): Happy Eyeballs concurrent racing between Binance & OKX
 *   with a 10-minute TTL memory of the fastest healthy venue, multiplexed over persistent WS pool.
 * - Explicit (`provider === 'okx'`): connects directly to OKX; only falls back to Binance on error/timeout.
 * - `upstreamOverrideUrl`: keeps direct single-socket behavior for local tests.
 */
export function startCryptoRelay({ params, signal, emit }: UpstreamRelayContext): UpstreamRelayHandle {
  const sym = params.symbol.toUpperCase();
  const tf = params.timeframe;
  const explicitOkx = params.provider === 'okx';
  const primaryAdapter = explicitOkx ? okxAdapter : binanceAdapter;
  const isComposite2m = tf === '2m';
  const useBinanceAggTrade = !params.upstreamOverrideUrl && !isComposite2m;

  let closed = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let warmup: ReturnType<typeof setTimeout> | undefined;
  let watchdogTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSubBarTs: number | null = null;
  let lastSubBarVol = 0;
  let lastValidTickAt = 0;
  let lastAggTradeAt = 0;
  let pollInFlight = false;
  let winnerVenue: CryptoVenue | null = null;
  let activeHandles: PoolSubscriptionHandle[] = [];
  let legacyWs: ServerWebSocketLike | null = null;
  let legacyConnectTimer: ReturnType<typeof setTimeout> | null = null;
  let legacyPingTimer: ReturnType<typeof setInterval> | null = null;
  const startAt = Date.now();
  let announced = false;

  const stopPolling = () => {
    clearTimeout(warmup);
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  };

  const clearWatchdog = () => {
    if (watchdogTimer) clearInterval(watchdogTimer);
    watchdogTimer = null;
  };

  const releasePoolHandles = (keepVenue?: CryptoVenue) => {
    const keep: PoolSubscriptionHandle[] = [];
    for (const h of activeHandles) {
      if (keepVenue && h.venue === keepVenue) keep.push(h);
      else h.unsubscribe();
    }
    activeHandles = keep;
  };

  const dropLegacyWs = () => {
    if (legacyConnectTimer) clearTimeout(legacyConnectTimer);
    legacyConnectTimer = null;
    if (legacyPingTimer) clearInterval(legacyPingTimer);
    legacyPingTimer = null;
    if (!legacyWs) return;
    const old = legacyWs;
    legacyWs = null;
    try {
      old.close();
    } catch {
      /* ignore */
    }
  };

  const startFallbackPoll = () => {
    if (pollTimer || closed) return;
    emit({
      type: 'status',
      state: 'fallback_poll',
      provider: winnerVenue ?? params.provider,
      message: '正在连接 WebSocket，快照同步中',
    });
    const poll = async () => {
      if (closed || pollInFlight) return;
      pollInFlight = true;
      try {
        const adapter = winnerVenue === 'okx' ? okxAdapter : primaryAdapter;
        const bars = await adapter.fetchKlines({ symbol: sym, timeframe: tf, limit: 2, signal });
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

  const handleVenuePayload = (venue: CryptoVenue, payload: Record<string, unknown>, reused: boolean) => {
    if (closed) return;
    if (winnerVenue && winnerVenue !== venue) return;

    const finalizeWinner = () => {
      const rttMs = Math.max(1, Date.now() - startAt);
      if (!winnerVenue) {
        winnerVenue = venue;
        if (!explicitOkx || venue === 'okx') {
          recordPreferredCryptoVenue(venue);
        }
        // Cancel losing racer immediately!
        releasePoolHandles(venue);
      }
      if (!announced) {
        announced = true;
        stopPolling();
        emit({ type: 'status', state: 'connected', provider: venue, rttMs, reused });
      }
      return rttMs;
    };

    if (venue === 'binance' && useBinanceAggTrade) {
      if (payload.e === 'aggTrade') {
        const trade = parseBinanceAggTradePayload(payload, sym);
        if (!trade) return;
        const now = Date.now();
        lastAggTradeAt = now;
        lastValidTickAt = now;
        const rttMs = finalizeWinner();
        emit({
          type: 'tick',
          market: 'crypto',
          symbol: sym,
          price: trade.price,
          timestamp: typeof payload.T === 'number' && Number.isFinite(payload.T) ? payload.T : trade.timestamp,
          volume: trade.volume,
          volumeMode: 'tick_delta',
          rttMs: announced ? undefined : rttMs,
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
      if (!isClosedBar && aggTradeActive) return;
      lastValidTickAt = Date.now();
      finalizeWinner();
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

    const tick = venue === 'binance' ? parseBinanceWsPayload(payload, sym) : parseOkxWsPayload(payload);
    if (!tick) return;
    lastValidTickAt = Date.now();
    finalizeWinner();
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
  };

  const startPooledConnection = (forcedVenue?: CryptoVenue) => {
    if (closed) return;
    releasePoolHandles();
    clearWatchdog();
    winnerVenue = null;
    announced = false;
    lastValidTickAt = 0;
    lastAggTradeAt = 0;

    const pool = getSharedCryptoWsPool();
    const cached = getPreferredCryptoVenue();

    // Respect explicit OKX preference; for default Binance, use forced failover venue,
    // 10-min cached healthy venue, or race Binance & OKX concurrently on cold start!
    const venuesToStart: CryptoVenue[] = forcedVenue
      ? [forcedVenue]
      : explicitOkx
        ? ['okx']
        : cached
          ? [cached]
          : ['binance', 'okx'];

    const evictAndFailover = (stalledVenue: CryptoVenue) => {
      if (closed) return;
      releasePoolHandles();
      invalidatePreferredCryptoVenue(stalledVenue);
      pool.evictVenue(stalledVenue);
      winnerVenue = null;
      announced = false;
      startFallbackPoll();
      const alt: CryptoVenue = stalledVenue === 'okx' ? 'binance' : 'okx';
      // Immediate failover to the alternate exchange (including if explicit OKX went zombie!)
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      startPooledConnection(alt);
    };

    const attachVenue = (venue: CryptoVenue) => {
      let handleRef: PoolSubscriptionHandle | null = null;
      const handle = pool.subscribe(
        venue,
        sym,
        tf,
        { useAggTrade: venue === 'binance' && useBinanceAggTrade, isComposite2m },
        {
          onFrame: (payload) => handleVenuePayload(venue, payload, Boolean(handleRef?.reused)),
          onError: () => {
            if (closed) return;
            if (explicitOkx && !forcedVenue) {
              // Keep explicit OKX selection isolated to OKX snapshots on immediate protocol error
              invalidatePreferredCryptoVenue('okx');
              announced = false;
              startFallbackPoll();
              if (!reconnectTimer) {
                reconnectTimer = setTimeout(() => {
                  reconnectTimer = null;
                  if (!closed) pool.reconnectVenue('okx');
                }, WS_RECONNECT_INTERVAL_MS);
              }
              return;
            }
            if (winnerVenue === venue || (venuesToStart.length === 1 && !announced)) {
              evictAndFailover(venue);
            }
          },
        },
      );
      handleRef = handle;
      activeHandles.push(handle);
    };

    for (const v of venuesToStart) attachVenue(v);

    const openedAt = Date.now();
    watchdogTimer = setInterval(() => {
      if (closed) return;
      const ref = lastValidTickAt || openedAt;
      const timeout = lastValidTickAt ? NO_TICK_SILENCE_WATCHDOG_MS : NO_TICK_FIRST_DATA_TIMEOUT_MS;
      if (Date.now() - ref > timeout) {
        const stalled: CryptoVenue | null =
          winnerVenue ?? (venuesToStart.length === 1 ? venuesToStart[0]! : null);
        if (stalled) {
          evictAndFailover(stalled);
          return;
        }
        // Both concurrent racers stayed silent: evict both pooled sockets & retry fresh
        releasePoolHandles();
        invalidatePreferredCryptoVenue();
        pool.evictVenue('binance');
        pool.evictVenue('okx');
        announced = false;
        winnerVenue = null;
        startFallbackPoll();
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          startPooledConnection();
        }, WS_RECONNECT_INTERVAL_MS);
      }
    }, 1000);
  };

  /** Direct path preserved strictly for `upstreamOverrideUrl` integration tests. */
  const startLegacyOverride = () => {
    const url = params.upstreamOverrideUrl!;
    const exchange: CryptoVenue = explicitOkx ? 'okx' : 'binance';
    let socket: ServerWebSocketLike;
    try {
      socket = createServerWebSocket(url);
    } catch {
      startFallbackPoll();
      return;
    }
    legacyWs = socket;

    legacyConnectTimer = setTimeout(() => {
      if (legacyWs === socket && !closed) {
        dropLegacyWs();
        startFallbackPoll();
      }
    }, FAILOVER_TIMEOUT_MS);

    socket.addEventListener('open', () => {
      if (legacyWs !== socket || closed) return;
      if (legacyConnectTimer) clearTimeout(legacyConnectTimer);
      legacyConnectTimer = null;
      if (exchange === 'okx' && !params.upstreamOverrideUrl) {
        socket.send(
          JSON.stringify({
            op: 'subscribe',
            args: [{ channel: toOkxChannel(tf), instId: toOkxInstId(sym) }],
          }),
        );
        legacyPingTimer = setInterval(() => socket.send('ping'), 20_000);
      }
    });

    socket.addEventListener('message', (ev) => {
      if (legacyWs !== socket || closed) return;
      const text = String(ev.data ?? '');
      if (text === 'pong') return;
      try {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (parsed.type === 'tick') {
          lastValidTickAt = Date.now();
          if (!announced) {
            announced = true;
            stopPolling();
            emit({ type: 'status', state: 'connected', provider: exchange, rttMs: Math.max(1, Date.now() - startAt) });
          }
          emit(parsed as unknown as Parameters<typeof emit>[0]);
          return;
        }
        handleVenuePayload(exchange, parsed, false);
      } catch {
        /* ignore */
      }
    });

    socket.addEventListener('close', () => {
      if (legacyWs !== socket || closed) return;
      dropLegacyWs();
      startFallbackPoll();
    });
  };

  const close = () => {
    if (closed) return;
    closed = true;
    clearWatchdog();
    stopPolling();
    releasePoolHandles();
    dropLegacyWs();
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
  };

  signal.addEventListener('abort', close, { once: true });

  if (params.upstreamOverrideUrl) {
    startLegacyOverride();
  } else {
    warmup = setTimeout(startFallbackPoll, 350);
    startPooledConnection();
  }

  return { close };
}
