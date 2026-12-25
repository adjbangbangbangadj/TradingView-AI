import { okxAdapter } from '../adapters/okxAdapter';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as wsFactory from './wsFactory';
import {
  NO_TICK_FIRST_DATA_TIMEOUT_MS,
  NO_TICK_SILENCE_WATCHDOG_MS,
  startCryptoRelay,
} from './cryptoRelay';
import {
  getPreferredCryptoVenue,
  POOL_IDLE_CLOSE_MS,
  recordPreferredCryptoVenue,
  resetSharedCryptoWsPool,
} from './cryptoWsPool';
import type { MarketStreamEvent, UpstreamRelayContext } from './types';

interface FakeSocket {
  url: string;
  sent: string[];
  closed: boolean;
  fire: (type: string, event?: { data?: unknown }) => void;
}

function mockSockets(): { sockets: FakeSocket[]; spy: ReturnType<typeof vi.spyOn> } {
  const sockets: FakeSocket[] = [];
  const spy = vi.spyOn(wsFactory, 'createServerWebSocket').mockImplementation((url: string) => {
    const listeners = new Map<string, Array<(ev: { data?: unknown }) => void>>();
    const item: FakeSocket = {
      url,
      sent: [],
      closed: false,
      fire: (type, event = {}) => {
        for (const fn of listeners.get(type) ?? []) fn(event);
      },
    };
    sockets.push(item);
    const socket: wsFactory.ServerWebSocketLike = {
      readyState: 1,
      send: (data: string) => item.sent.push(data),
      close: () => {
        item.closed = true;
      },
      addEventListener: (type, fn) => {
        const arr = listeners.get(type) ?? [];
        arr.push(fn);
        listeners.set(type, arr);
      },
    };
    return socket;
  });
  return { sockets, spy };
}

function context(provider: 'binance' | 'okx', events: MarketStreamEvent[]): UpstreamRelayContext {
  const ac = new AbortController();
  return {
    params: { market: 'crypto', provider, symbol: 'BTCUSDT', timeframe: '1m' },
    signal: ac.signal,
    emit: (event) => events.push(event),
  };
}

describe('crypto relay low-latency paths', () => {
  afterEach(() => {
    resetSharedCryptoWsPool();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('uses only OKX snapshots while reconnecting an interrupted OKX stream', async () => {
    vi.useFakeTimers();
    const load = vi.spyOn(okxAdapter, 'fetchKlines').mockResolvedValue([]);
    const { sockets } = mockSockets();
    const events: MarketStreamEvent[] = [];
    const handle = startCryptoRelay(context('okx', events));

    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.url).toBe('wss://ws.okx.com:443/ws/v5/business');
    sockets[0]!.fire('open');
    expect(JSON.parse(sockets[0]!.sent[0]!)).toMatchObject({
      op: 'subscribe',
      args: [{ channel: 'candle1m', instId: 'BTC-USDT' }],
    });
    expect(events.some((e) => e.type === 'status' && e.state === 'connected')).toBe(false);

    sockets[0]!.fire('message', {
      data: JSON.stringify({ event: 'error', code: '60018', msg: 'Subscribe failed' }),
    });
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'status', state: 'fallback_poll', provider: 'okx' }),
    );
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(sockets).toHaveLength(2);
    expect(sockets[1]!.url).toBe(sockets[0]!.url);
    handle.close();
    // Broken socket[0] was closed on reconnect; warm socket[1] stays pooled until idle reap
    expect(sockets[0]!.closed).toBe(true);
    expect(sockets[1]!.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(POOL_IDLE_CLOSE_MS + 10);
    expect(sockets.every((s) => s.closed)).toBe(true);
  });

  it('drives Binance price ticks from aggTrade and uses kline frames for reconciliation', () => {
    const { sockets } = mockSockets();
    const events: MarketStreamEvent[] = [];
    const handle = startCryptoRelay(context('binance', events));
    const now = Date.now();
    const bucket = Math.floor(now / 60_000) * 60_000;
    const socket = sockets[0]!;
    socket.fire('open');

    const frame = (data: Record<string, unknown>) =>
      JSON.stringify({ stream: 'btcusdt@kline_1m', data });
    const kline = (close: number, volume: number, closed: boolean) => ({
      e: 'kline',
      E: now,
      s: 'BTCUSDT',
      k: { t: bucket, o: 100, h: 102, l: 99, c: close, v: volume, x: closed },
    });

    // Before any aggTrade arrives, the kline stream still drives the chart (legacy fallback).
    socket.fire('message', { data: frame(kline(101, 1, false)) });
    expect(events.some((e) => e.type === 'status' && e.state === 'connected' && e.provider === 'binance')).toBe(true);
    expect(events.filter((e) => e.type === 'tick')).toMatchObject([
      { price: 101, volume: 1, volumeMode: 'bar_replace' },
    ]);

    // aggTrade supplies the immediate price + tick_delta volume.
    socket.fire('message', {
      data: JSON.stringify({
        stream: 'btcusdt@aggTrade',
        data: { e: 'aggTrade', E: now, s: 'BTCUSDT', p: '101.5', q: '0.25' },
      }),
    });
    expect(events.filter((e) => e.type === 'tick').at(-1)).toMatchObject({
      price: 101.5,
      volume: 0.25,
      volumeMode: 'tick_delta',
    });

    // Unclosed kline snapshots are ignored while aggTrade is active (no stale-price flicker).
    socket.fire('message', { data: frame(kline(100.5, 1.1, false)) });
    expect(events.filter((e) => e.type === 'tick')).toHaveLength(2);

    // A closed-bar kline frame is still used to reconcile official OHLCV.
    socket.fire('message', { data: frame(kline(101.4, 1.3, true)) });
    expect(events.filter((e) => e.type === 'tick').at(-1)).toMatchObject({
      price: 101.4,
      volume: 1.3,
      volumeMode: 'bar_replace',
      barTimestamp: bucket,
    });
    handle.close();
  });

  it('evicts a silent 0-tick OKX pooled socket, clears 10-min TTL cache, and fails over immediately to Binance', async () => {
    vi.useFakeTimers();
    // Simulate OKX having won an earlier race and sitting in the 10-minute preferred cache
    recordPreferredCryptoVenue('okx', Date.now());
    expect(getPreferredCryptoVenue()).toBe('okx');

    const { sockets } = mockSockets();
    const events: MarketStreamEvent[] = [];
    const handle = startCryptoRelay(context('binance', events));

    // Starts on cached OKX socket only
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.url).toContain('okx.com');
    sockets[0]!.fire('open');

    // OKX stays open in zombie state with 0 ticks past NO_TICK_FIRST_DATA_TIMEOUT_MS
    await vi.advanceTimersByTimeAsync(NO_TICK_FIRST_DATA_TIMEOUT_MS + 1100);

    // Zombie OKX socket MUST be closed/evicted, 10-min cache cleared, and Binance opened immediately!
    expect(sockets[0]!.closed).toBe(true);
    expect(getPreferredCryptoVenue()).toBeNull();
    const binanceSocket = sockets.find((s) => s.url.includes('binance.vision'));
    expect(binanceSocket).toBeDefined();

    // Binance delivers live aggTrade tick and becomes the new preferred venue
    binanceSocket!.fire('open');
    const now = Date.now();
    binanceSocket!.fire('message', {
      data: JSON.stringify({
        stream: 'btcusdt@aggTrade',
        data: { e: 'aggTrade', E: now, s: 'BTCUSDT', p: '48500.5', q: '0.5' },
      }),
    });
    expect(getPreferredCryptoVenue()).toBe('binance');
    expect(events.filter((e) => e.type === 'tick').at(-1)).toMatchObject({
      price: 48500.5,
      volumeMode: 'tick_delta',
    });

    // If Binance later goes silent for >6s (NO_TICK_SILENCE_WATCHDOG_MS), it is also evicted & fails over
    await vi.advanceTimersByTimeAsync(NO_TICK_SILENCE_WATCHDOG_MS + 1100);
    expect(binanceSocket!.closed).toBe(true);

    handle.close();
  });
});
