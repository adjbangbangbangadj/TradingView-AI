import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as wsFactory from './stream/wsFactory';
import { alpacaAdapter } from './adapters/alpacaAdapter';
import { finnhubAdapter } from './adapters/finnhubAdapter';
import { alignBucketTimestamp, mergeTickIntoCandle } from './liveBarBuilder';
import { parseAlpacaFrames, parseFinnhubTrades, UsStockWsStream } from './usStockWs';
import type { Candle, ConnStatus } from '../types';

class FakeWs {
  static instances: FakeWs[] = [];
  readyState = 1;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeWs.instances.push(this);
  }
  send(msg: string) {
    this.sent.push(msg);
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
}

describe('liveBarBuilder', () => {
  it('merges same-bar ticks into high/low/close/volume and rolls over cleanly on next bucket', () => {
    const t0 = alignBucketTimestamp(Date.UTC(2026, 11, 17, 15, 0), '15m');
    const seed: Candle = { timestamp: t0, open: 200, high: 201, low: 199, close: 200.5, volume: 100 };

    const c1 = mergeTickIntoCandle(seed, { price: 202.5, volume: 50, timestamp: t0 + 60_000 }, '15m');
    expect(c1).toEqual({ timestamp: t0, open: 200, high: 202.5, low: 199, close: 202.5, volume: 150 });

    const c2 = mergeTickIntoCandle(c1, { price: 198.2, volume: 25, timestamp: t0 + 120_000 }, '15m');
    expect(c2).toEqual({ timestamp: t0, open: 200, high: 202.5, low: 198.2, close: 198.2, volume: 175 });

    // Next 15m bucket opens a brand new candle
    const nextT = t0 + 15 * 60_000;
    const c3 = mergeTickIntoCandle(c2, { price: 203, volume: 10, timestamp: nextT + 5000 }, '15m');
    expect(c3).toEqual({ timestamp: nextT, open: 203, high: 203, low: 203, close: 203, volume: 10 });

    // Stale tick ignored
    expect(mergeTickIntoCandle(c3, { price: 190, volume: 5, timestamp: t0 + 1000 }, '15m')).toBeNull();
  });
});

describe('UsStockWsStream (Finnhub & Alpaca)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWs.instances = [];
  });
  afterEach(() => vi.useRealTimers());

  it('connects Finnhub WS, subscribes symbol, and synthesizes live candles from trade ticks', () => {
    const t0 = alignBucketTimestamp(Date.UTC(2026, 11, 17, 15, 0), '15m');
    const emitted: Candle[] = [];
    const statuses: ConnStatus[] = [];
    const stream = new UsStockWsStream({
      provider: 'finnhub',
      symbol: 'AAPL',
      timeframe: '15m',
      apiKey: 'finn_test_key',
      getSeedCandle: () => ({ timestamp: t0, open: 200, high: 200, low: 200, close: 200, volume: 10 }),
      onCandle: (c) => emitted.push(c),
      onStatus: (s) => statuses.push(s),
      WebSocketImpl: FakeWs as unknown as typeof WebSocket,
    });

    stream.connect();
    const ws = FakeWs.instances[0]!;
    expect(ws.url).toBe('wss://ws.finnhub.io?token=finn_test_key');
    ws.onopen!();
    expect(ws.sent).toEqual([JSON.stringify({ type: 'subscribe', symbol: 'AAPL' })]);
    expect(statuses).toEqual(['connecting', 'live']);

    ws.onmessage!({
      data: JSON.stringify({
        type: 'trade',
        data: [
          { s: 'AAPL', p: 201.5, t: t0 + 30_000, v: 20 },
          { s: 'MSFT', p: 450, t: t0 + 31_000, v: 5 }, // other symbol ignored
        ],
      }),
    });

    expect(emitted).toEqual([{ timestamp: t0, open: 200, high: 201.5, low: 200, close: 201.5, volume: 30 }]);
    stream.close();
    expect(ws.sent.at(-1)).toBe(JSON.stringify({ type: 'unsubscribe', symbol: 'AAPL' }));
  });

  it('completes Alpaca IEX auth -> subscribe handshake and merges trades', () => {
    const t0 = alignBucketTimestamp(Date.UTC(2026, 11, 17, 15, 0), '15m');
    const emitted: Candle[] = [];
    const statuses: ConnStatus[] = [];
    const stream = new UsStockWsStream({
      provider: 'alpaca',
      symbol: 'NVDA',
      timeframe: '15m',
      apiKey: 'PK_KEY',
      apiSecret: 'PK_SECRET',
      getSeedCandle: () => ({ timestamp: t0, open: 120, high: 120, low: 120, close: 120, volume: 50 }),
      onCandle: (c) => emitted.push(c),
      onStatus: (s) => statuses.push(s),
      WebSocketImpl: FakeWs as unknown as typeof WebSocket,
    });

    stream.connect();
    const ws = FakeWs.instances[0]!;
    ws.onopen!();
    expect(JSON.parse(ws.sent[0]!)).toEqual({ action: 'auth', key: 'PK_KEY', secret: 'PK_SECRET' });

    ws.onmessage!({ data: JSON.stringify([{ T: 'success', msg: 'authenticated' }]) });
    expect(statuses.at(-1)).toBe('live');
    expect(JSON.parse(ws.sent[1]!)).toEqual({ action: 'subscribe', trades: ['NVDA'] });

    ws.onmessage!({
      data: JSON.stringify([{ T: 't', S: 'NVDA', p: 121.25, s: 100, t: new Date(t0 + 40_000).toISOString() }]),
    });
    expect(emitted.at(-1)).toEqual({ timestamp: t0, open: 120, high: 121.25, low: 120, close: 121.25, volume: 150 });
    stream.close();
  });

  it('surfaces Alpaca auth failures cleanly without infinite reconnect loop', () => {
    const authErrors: string[] = [];
    const stream = new UsStockWsStream({
      provider: 'alpaca',
      symbol: 'AAPL',
      timeframe: '15m',
      apiKey: 'BAD',
      apiSecret: 'BAD',
      getSeedCandle: () => null,
      onCandle: () => {},
      onStatus: () => {},
      onAuthError: (m) => authErrors.push(m),
      WebSocketImpl: FakeWs as unknown as typeof WebSocket,
    });
    stream.connect();
    const ws = FakeWs.instances[0]!;
    ws.onopen!();
    ws.onmessage!({ data: JSON.stringify([{ T: 'error', code: 402, msg: 'auth failed' }]) });
    expect(authErrors[0]).toContain('鉴权失败');
    vi.advanceTimersByTime(10_000);
    expect(FakeWs.instances).toHaveLength(1);
    stream.close();
  });

  it('parses helper frames accurately', () => {
    expect(parseFinnhubTrades({ type: 'ping' }, 'AAPL')).toEqual([]);
    expect(parseAlpacaFrames([{ T: 't', S: 'AAPL', p: 150, s: 10, t: '2026-01-01T15:00:00Z' }], 'AAPL').ticks).toHaveLength(1);
  });
});

describe('Finnhub & Alpaca REST adapters', () => {
  afterEach(() => vi.restoreAllMocks());

  it('Finnhub seamlessly falls back to Yahoo history on free-tier 403 while patching latest quote', async () => {
    const t0 = Date.UTC(2026, 0, 5, 14, 30) / 1000;
    vi.spyOn(globalThis, 'fetch')
      // 1) Finnhub /stock/candle returns 403 on free tier
      .mockResolvedValueOnce(new Response('{"error":"access denied"}', { status: 403 }))
      // 2) Finnhub /quote succeeds with real-time quote 215.5
      .mockResolvedValueOnce(new Response(JSON.stringify({ c: 215.5, dp: 1.8 }), { status: 200 }))
      // 3) Eastmoney US fallback history
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              code: 'AAPL',
              name: '苹果',
              klines: ['2026-01-05,210,211,212,209,1000'],
            },
          }),
          { status: 200 },
        ),
      );

    const bars = await finnhubAdapter.fetchKlines({ symbol: 'AAPL', timeframe: '1d', limit: 50, apiKey: 'free_key' });
    expect(bars).toHaveLength(1);
    expect(bars[0]!.close).toBe(215.5);
    expect(bars[0]!.high).toBe(215.5);
  });

  it('Alpaca requires both key and secret and parses IEX bars cleanly', async () => {
    vi.spyOn(wsFactory, 'getServerProxyAgent').mockReturnValue(undefined);
    await expect(
      alpacaAdapter.fetchKlines({ symbol: 'AAPL', timeframe: '1h', limit: 10, apiKey: 'only_key' }),
    ).rejects.toMatchObject({ code: 'AUTH_FAILED' });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          bars: [{ t: '2026-01-05T15:00:00Z', o: 190, h: 192, l: 189, c: 191.5, v: 5000 }],
        }),
        { status: 200 },
      ),
    );
    const bars = await alpacaAdapter.fetchKlines({
      symbol: 'AAPL',
      timeframe: '1h',
      limit: 10,
      apiKey: 'PK1',
      apiSecret: 'SK1',
    });
    expect(bars).toEqual([
      { timestamp: Date.parse('2026-01-05T15:00:00Z'), open: 190, high: 192, low: 189, close: 191.5, volume: 5000 },
    ]);
  });
});
