/**
 * Server-side Crypto WebSocket Multiplexing Pool (Binance & OKX only).
 *
 * - Happy Eyeballs concurrent venue racing on cold start (when user uses default `binance`
 *   and no fresh 10-min TTL winner is cached).
 * - Explicit `okx` preference connects directly to OKX and only falls back to Binance on failure.
 * - Persistent WS connection reuse with ref-counted `SUBSCRIBE` / `UNSUBSCRIBE` frames.
 * - Automatic idle reap (60s after last subscriber unsubscribes) + heartbeat ping (OKX).
 * - Zero dependency on Alpaca (Alpaca strictly keeps single-connection semantics in usStockRelay).
 */

import { toOkxChannel, toOkxInstId } from '../catalog';
import { createServerWebSocket, type ServerWebSocketLike } from './wsFactory';
import type { Timeframe } from '../../types';

export type CryptoVenue = 'binance' | 'okx';

export const PREFERRED_VENUE_TTL_MS = 10 * 60_000;
export const POOL_IDLE_CLOSE_MS = 60_000;
export const POOL_SOCKET_SILENCE_MS = 20_000;
const CHANNEL_RESUBSCRIBE_STALE_MS = 5_000;
const RECONNECT_DELAY_MS = 1500;
const OKX_PING_INTERVAL_MS = 15_000;

const BINANCE_MULTIPLEX_URL = (
  process.env.BINANCE_STREAM_URL ||
  process.env.BINANCE_WS_BASE?.replace(/\/ws\/?$/i, '/stream') ||
  'wss://data-stream.binance.vision/stream'
).trim();
const OKX_MULTIPLEX_URL = (
  process.env.OKX_WS_URL || 'wss://ws.okx.com:443/ws/v5/business'
).trim();

export interface PreferredVenueState {
  venue: CryptoVenue;
  recordedAt: number;
}

let preferredState: PreferredVenueState | null = null;

export function getPreferredCryptoVenue(now = Date.now()): CryptoVenue | null {
  if (!preferredState) return null;
  if (now - preferredState.recordedAt > PREFERRED_VENUE_TTL_MS) {
    preferredState = null;
    return null;
  }
  return preferredState.venue;
}

export function recordPreferredCryptoVenue(venue: CryptoVenue, now = Date.now()): void {
  preferredState = { venue, recordedAt: now };
}

export function invalidatePreferredCryptoVenue(venue?: CryptoVenue): void {
  if (!venue || preferredState?.venue === venue) {
    preferredState = null;
  }
}

export interface PoolFrameHandler {
  onFrame: (payload: Record<string, unknown>, reused: boolean) => void;
  onError?: () => void;
}

export interface PoolSubscriptionHandle {
  venue: CryptoVenue;
  reused: boolean;
  unsubscribe: () => void;
}

interface ChannelEntry {
  streamKeys: string[];
  okxArgs?: Array<{ channel: string; instId: string }>;
  handlers: Set<PoolFrameHandler>;
  activeOnSocket: boolean;
  lastFrameAt: number;
}

export type WsFactory = (url: string) => ServerWebSocketLike;

class VenueConnection {
  private ws: ServerWebSocketLike | null = null;
  private isOpen = false;
  private channels = new Map<string, ChannelEntry>();
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private silenceTimer: ReturnType<typeof setInterval> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMessageAt = 0;
  private subIdSeq = 1;
  private manuallyClosed = false;

  constructor(
    readonly venue: CryptoVenue,
    private readonly url: string,
    private readonly wsFactory: WsFactory,
    private readonly idleCloseMs: number,
  ) {}

  get hasOpenSocket(): boolean {
    return this.ws !== null && this.isOpen;
  }

  get activeSubscriberCount(): number {
    let total = 0;
    for (const ch of this.channels.values()) total += ch.handlers.size;
    return total;
  }

  subscribe(
    channelKey: string,
    spec: { streamKeys: string[]; okxArgs?: Array<{ channel: string; instId: string }> },
    handler: PoolFrameHandler,
  ): PoolSubscriptionHandle {
    this.clearIdleTimer();
    const socketDead =
      this.ws === null || this.ws.readyState === 2 || this.ws.readyState === 3;
    const reused = !socketDead && (this.isOpen || this.ws!.readyState === 0 || this.ws!.readyState === 1);

    let entry = this.channels.get(channelKey);
    if (!entry) {
      entry = {
        streamKeys: spec.streamKeys,
        okxArgs: spec.okxArgs,
        handlers: new Set(),
        activeOnSocket: false,
        lastFrameAt: 0,
      };
      this.channels.set(channelKey, entry);
    }
    entry.handlers.add(handler);

    const channelStale =
      entry.activeOnSocket &&
      entry.lastFrameAt > 0 &&
      Date.now() - entry.lastFrameAt > CHANNEL_RESUBSCRIBE_STALE_MS;

    if (socketDead) {
      this.openSocket();
    } else if (this.isOpen && (!entry.activeOnSocket || channelStale)) {
      this.sendSubscribe(entry);
    }

    return {
      venue: this.venue,
      reused,
      unsubscribe: () => {
        const cur = this.channels.get(channelKey);
        if (!cur) return;
        cur.handlers.delete(handler);
        if (cur.handlers.size === 0) {
          if (this.isOpen && cur.activeOnSocket) {
            this.sendUnsubscribe(cur);
          }
          this.channels.delete(channelKey);
        }
        if (this.activeSubscriberCount === 0) {
          this.scheduleIdleClose();
        }
      },
    };
  }

  forceReconnect(): void {
    if (this.manuallyClosed || this.activeSubscriberCount === 0) return;
    this.dropSocket();
    this.openSocket();
  }

  /**
   * Immediately evict & close a zombie/silent pooled socket and clear its
   * 10-minute Happy Eyeballs preferred-venue cache. If other active subscribers
   * remain on this venue, re-opens a fresh socket cleanly.
   */
  evict(): void {
    invalidatePreferredCryptoVenue(this.venue);
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.dropSocket();
    if (!this.manuallyClosed && this.activeSubscriberCount > 0) {
      this.openSocket();
    }
  }

  dispose(): void {
    this.manuallyClosed = true;
    this.clearIdleTimer();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.dropSocket();
    this.channels.clear();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private scheduleIdleClose(): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.activeSubscriberCount === 0) {
        this.manuallyClosed = true;
        this.dropSocket();
      }
    }, this.idleCloseMs);
  }

  private dropSocket(): void {
    this.isOpen = false;
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    if (this.silenceTimer) clearInterval(this.silenceTimer);
    this.silenceTimer = null;
    for (const ch of this.channels.values()) ch.activeOnSocket = false;
    if (!this.ws) return;
    const old = this.ws;
    this.ws = null;
    try {
      old.close();
    } catch {
      /* ignore */
    }
  }

  private openSocket(): void {
    this.manuallyClosed = false;
    this.dropSocket();
    let socket: ServerWebSocketLike;
    try {
      socket = this.wsFactory(this.url);
    } catch {
      this.notifyErrors();
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;

    socket.addEventListener('open', () => {
      if (this.ws !== socket) return;
      this.isOpen = true;
      this.lastMessageAt = Date.now();
      for (const ch of this.channels.values()) {
        if (ch.handlers.size > 0 && !ch.activeOnSocket) {
          this.sendSubscribe(ch);
        }
      }
      if (this.venue === 'okx') {
        this.pingTimer = setInterval(() => {
          if (this.ws !== socket || !this.isOpen) return;
          try {
            socket.send('ping');
          } catch {
            /* ignore */
          }
        }, OKX_PING_INTERVAL_MS);
      }
      this.silenceTimer = setInterval(() => {
        if (this.ws !== socket || !this.isOpen) return;
        if (this.activeSubscriberCount === 0) return;
        if (Date.now() - this.lastMessageAt > POOL_SOCKET_SILENCE_MS) {
          invalidatePreferredCryptoVenue(this.venue);
          this.notifyErrors();
          this.forceReconnect();
        }
      }, 5_000);
    });

    socket.addEventListener('message', (ev) => {
      if (this.ws !== socket) return;
      const now = Date.now();
      this.lastMessageAt = now;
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

      if (this.venue === 'okx') {
        if (frame.event === 'error') {
          invalidatePreferredCryptoVenue('okx');
          this.notifyErrors();
          return;
        }
        const arg = frame.arg as { channel?: string; instId?: string } | undefined;
        if (!arg?.channel || !arg?.instId) return;
        const key = `${arg.channel}:${arg.instId}`;
        const entry = this.channels.get(key);
        if (!entry) return;
        entry.lastFrameAt = now;
        for (const h of Array.from(entry.handlers)) {
          h.onFrame(frame, true);
        }
        return;
      }

      // Binance combined stream `{ stream, data }`
      if (typeof frame.stream === 'string' && frame.data && typeof frame.data === 'object') {
        const streamName = frame.stream;
        const payload = frame.data as Record<string, unknown>;
        for (const entry of this.channels.values()) {
          if (entry.streamKeys.includes(streamName)) {
            entry.lastFrameAt = now;
            for (const h of Array.from(entry.handlers)) {
              h.onFrame(payload, true);
            }
          }
        }
      }
    });

    socket.addEventListener('error', () => {
      if (this.ws !== socket) return;
      this.notifyErrors();
    });

    socket.addEventListener('close', () => {
      if (this.ws !== socket) return;
      this.dropSocket();
      if (!this.manuallyClosed && this.activeSubscriberCount > 0) {
        this.notifyErrors();
        this.scheduleReconnect();
      }
    });
  }

  private notifyErrors(): void {
    for (const ch of this.channels.values()) {
      for (const h of Array.from(ch.handlers)) {
        h.onError?.();
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.manuallyClosed || this.activeSubscriberCount === 0 || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manuallyClosed && this.activeSubscriberCount > 0 && !this.ws) {
        this.openSocket();
      }
    }, RECONNECT_DELAY_MS);
  }

  private sendSubscribe(entry: ChannelEntry): void {
    if (!this.ws || !this.isOpen) return;
    try {
      if (this.venue === 'binance') {
        this.ws.send(
          JSON.stringify({
            method: 'SUBSCRIBE',
            params: entry.streamKeys,
            id: this.subIdSeq++,
          }),
        );
      } else if (entry.okxArgs && entry.okxArgs.length > 0) {
        this.ws.send(JSON.stringify({ op: 'subscribe', args: entry.okxArgs }));
      }
      entry.activeOnSocket = true;
    } catch {
      this.notifyErrors();
    }
  }

  private sendUnsubscribe(entry: ChannelEntry): void {
    if (!this.ws || !this.isOpen) return;
    try {
      if (this.venue === 'binance') {
        this.ws.send(
          JSON.stringify({
            method: 'UNSUBSCRIBE',
            params: entry.streamKeys,
            id: this.subIdSeq++,
          }),
        );
      } else if (entry.okxArgs && entry.okxArgs.length > 0) {
        this.ws.send(JSON.stringify({ op: 'unsubscribe', args: entry.okxArgs }));
      }
      entry.activeOnSocket = false;
    } catch {
      /* ignore */
    }
  }
}

export class CryptoWsPool {
  private readonly venues: Record<CryptoVenue, VenueConnection>;

  constructor(
    wsFactory: WsFactory = (url) => createServerWebSocket(url),
    idleCloseMs = POOL_IDLE_CLOSE_MS,
  ) {
    this.venues = {
      binance: new VenueConnection('binance', BINANCE_MULTIPLEX_URL, wsFactory, idleCloseMs),
      okx: new VenueConnection('okx', OKX_MULTIPLEX_URL, wsFactory, idleCloseMs),
    };
  }

  subscribe(
    venue: CryptoVenue,
    symbol: string,
    timeframe: Timeframe,
    options: { useAggTrade: boolean; isComposite2m: boolean },
    handler: PoolFrameHandler,
  ): PoolSubscriptionHandle {
    const sym = symbol.toUpperCase();
    if (venue === 'binance') {
      const streamTf = options.isComposite2m ? '1m' : timeframe;
      const lower = sym.toLowerCase();
      const streamKeys = options.useAggTrade
        ? [`${lower}@aggTrade`, `${lower}@kline_${streamTf}`]
        : [`${lower}@kline_${streamTf}`];
      const key = `binance:${streamKeys.join('|')}`;
      return this.venues.binance.subscribe(key, { streamKeys }, handler);
    }
    const channel = toOkxChannel(timeframe);
    const instId = toOkxInstId(sym);
    const key = `${channel}:${instId}`;
    return this.venues.okx.subscribe(
      key,
      { streamKeys: [key], okxArgs: [{ channel, instId }] },
      handler,
    );
  }

  /** Test & diagnostics helper */
  getSubscriberCount(venue: CryptoVenue): number {
    return this.venues[venue].activeSubscriberCount;
  }

  /** Force immediate socket replacement for a venue (used on explicit protocol error). */
  reconnectVenue(venue: CryptoVenue): void {
    this.venues[venue].forceReconnect();
  }

  /** Destroy & evict a silent/zombie pooled socket and clear its 10-min TTL preference. */
  evictVenue(venue: CryptoVenue): void {
    this.venues[venue].evict();
  }

  disposeAll(): void {
    this.venues.binance.dispose();
    this.venues.okx.dispose();
  }
}

let sharedPool: CryptoWsPool | null = null;

export function getSharedCryptoWsPool(): CryptoWsPool {
  if (!sharedPool) {
    sharedPool = new CryptoWsPool();
  }
  return sharedPool;
}

export function resetSharedCryptoWsPool(): void {
  sharedPool?.disposeAll();
  sharedPool = null;
  invalidatePreferredCryptoVenue();
}
