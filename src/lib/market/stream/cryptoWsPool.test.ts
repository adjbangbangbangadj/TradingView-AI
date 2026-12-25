import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CryptoWsPool,
  getPreferredCryptoVenue,
  invalidatePreferredCryptoVenue,
  POOL_IDLE_CLOSE_MS,
  POOL_SOCKET_SILENCE_MS,
  PREFERRED_VENUE_TTL_MS,
  recordPreferredCryptoVenue,
} from './cryptoWsPool';
import type { ServerWebSocketLike } from './wsFactory';

class FakeSocket implements ServerWebSocketLike {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  private listeners = new Map<string, Array<(ev: { data?: unknown }) => void>>();

  constructor(public url: string) {}

  addEventListener(type: string, listener: (ev: { data?: unknown }) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.closed = true;
    this.readyState = 3;
    this.emit('close', {});
  }

  open() {
    this.readyState = 1;
    this.emit('open', {});
  }

  emit(type: string, ev: { data?: unknown }) {
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
}

describe('preferred crypto venue TTL memory', () => {
  beforeEach(() => invalidatePreferredCryptoVenue());

  it('stores preferred venue for 10 minutes and expires afterward', () => {
    const t0 = 1_000_000;
    recordPreferredCryptoVenue('okx', t0);
    expect(getPreferredCryptoVenue(t0 + 5 * 60_000)).toBe('okx');
    expect(getPreferredCryptoVenue(t0 + PREFERRED_VENUE_TTL_MS + 1)).toBeNull();
  });

  it('invalidates only matching venue', () => {
    recordPreferredCryptoVenue('binance', 100);
    invalidatePreferredCryptoVenue('okx');
    expect(getPreferredCryptoVenue(200)).toBe('binance');
    invalidatePreferredCryptoVenue('binance');
    expect(getPreferredCryptoVenue(200)).toBeNull();
  });
});

describe('CryptoWsPool multiplexing & idle reaping', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reuses a single persistent Binance WS via SUBSCRIBE/UNSUBSCRIBE and reaps after idle timeout', () => {
    const sockets: FakeSocket[] = [];
    const pool = new CryptoWsPool((url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    }, POOL_IDLE_CLOSE_MS);

    const framesA: Record<string, unknown>[] = [];
    const subA = pool.subscribe(
      'binance',
      'BTCUSDT',
      '15m',
      { useAggTrade: true, isComposite2m: false },
      { onFrame: (p) => framesA.push(p) },
    );

    expect(sockets).toHaveLength(1);
    expect(subA.reused).toBe(false);
    sockets[0]!.open();
    expect(JSON.parse(sockets[0]!.sent[0]!)).toMatchObject({
      method: 'SUBSCRIBE',
      params: ['btcusdt@aggTrade', 'btcusdt@kline_15m'],
    });

    // Second symbol reuses the exact same WS connection (ZERO new TCP/TLS/WS handshake!)
    const framesB: Record<string, unknown>[] = [];
    const subB = pool.subscribe(
      'binance',
      'ETHUSDT',
      '15m',
      { useAggTrade: true, isComposite2m: false },
      { onFrame: (p) => framesB.push(p) },
    );
    expect(sockets).toHaveLength(1);
    expect(subB.reused).toBe(true);
    expect(JSON.parse(sockets[0]!.sent[1]!)).toMatchObject({
      method: 'SUBSCRIBE',
      params: ['ethusdt@aggTrade', 'ethusdt@kline_15m'],
    });

    // Dispatch multiplexed frames to matching subscriber only
    sockets[0]!.emit('message', {
      data: JSON.stringify({ stream: 'btcusdt@aggTrade', data: { e: 'aggTrade', p: '90000' } }),
    });
    sockets[0]!.emit('message', {
      data: JSON.stringify({ stream: 'ethusdt@aggTrade', data: { e: 'aggTrade', p: '3000' } }),
    });
    expect(framesA).toHaveLength(1);
    expect(framesA[0]!.p).toBe('90000');
    expect(framesB).toHaveLength(1);
    expect(framesB[0]!.p).toBe('3000');

    // Unsubscribe A sends UNSUBSCRIBE without closing socket
    subA.unsubscribe();
    expect(sockets[0]!.closed).toBe(false);
    expect(JSON.parse(sockets[0]!.sent[2]!)).toMatchObject({
      method: 'UNSUBSCRIBE',
      params: ['btcusdt@aggTrade', 'btcusdt@kline_15m'],
    });

    // Unsubscribe B keeps socket warm for idle period, then auto-closes
    subB.unsubscribe();
    expect(sockets[0]!.closed).toBe(false);
    vi.advanceTimersByTime(POOL_IDLE_CLOSE_MS - 10);
    expect(sockets[0]!.closed).toBe(false);
    vi.advanceTimersByTime(20);
    expect(sockets[0]!.closed).toBe(true);

    pool.disposeAll();
  });

  it('multiplexes OKX business subscriptions and invalidates TTL cache on OKX error event', () => {
    recordPreferredCryptoVenue('okx', Date.now());
    const sockets: FakeSocket[] = [];
    const pool = new CryptoWsPool((url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    });

    const onError = vi.fn();
    const sub = pool.subscribe(
      'okx',
      'BTCUSDT',
      '15m',
      { useAggTrade: false, isComposite2m: false },
      { onFrame: vi.fn(), onError },
    );
    sockets[0]!.open();
    expect(JSON.parse(sockets[0]!.sent[0]!)).toMatchObject({
      op: 'subscribe',
      args: [{ channel: 'candle15m', instId: 'BTC-USDT' }],
    });

    sockets[0]!.emit('message', { data: JSON.stringify({ event: 'error', msg: 'boom' }) });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(getPreferredCryptoVenue()).toBeNull();

    sub.unsubscribe();
    pool.disposeAll();
  });

  it('replaces zombie pooled socket on prolonged message silence and clears preferred venue cache', () => {
    recordPreferredCryptoVenue('okx', Date.now());
    const sockets: FakeSocket[] = [];
    const pool = new CryptoWsPool((url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    });

    const onError = vi.fn();
    const sub = pool.subscribe(
      'okx',
      'BTCUSDT',
      '15m',
      { useAggTrade: false, isComposite2m: false },
      { onFrame: vi.fn(), onError },
    );
    sockets[0]!.open();

    // Advance past socket silence budget without any message or pong
    vi.advanceTimersByTime(POOL_SOCKET_SILENCE_MS + 6_000);
    expect(sockets[0]!.closed).toBe(true);
    expect(getPreferredCryptoVenue()).toBeNull();
    expect(onError).toHaveBeenCalled();
    expect(sockets.length).toBeGreaterThanOrEqual(2);

    sub.unsubscribe();
    pool.disposeAll();
  });
});
