import { afterEach, describe, expect, it, vi } from 'vitest';
import { alpacaAdapter, alpacaTimeframe, normalizeAlpacaFeed } from './alpacaAdapter';
import { MarketProviderError } from '../adapter';
import { startUsStockRelay } from '../stream/usStockRelay';
import * as wsFactory from '../stream/wsFactory';
import type { MarketStreamEvent } from '../stream/types';
import { TIMEFRAMES } from '../../types';

describe('alpacaAdapter 9-timeframe mapping, WS state machine & secret redaction', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maps all 9 timeframes natively and normalizes feed to iex/sip', () => {
    const expected: Record<(typeof TIMEFRAMES)[number], string> = {
      '1m': '1Min',
      '2m': '2Min',
      '3m': '3Min',
      '5m': '5Min',
      '15m': '15Min',
      '30m': '30Min',
      '1h': '1Hour',
      '4h': '4Hour',
      '1d': '1Day',
    };
    for (const tf of TIMEFRAMES) {
      expect(alpacaTimeframe(tf).apiTf).toBe(expected[tf]);
    }
    expect(normalizeAlpacaFeed(undefined)).toBe('iex');
    expect(normalizeAlpacaFeed('SIP')).toBe('sip');
    expect(normalizeAlpacaFeed('unknown')).toBe('iex');
  });

  it('sends APCA headers + feed param on REST and redacts both Key and Secret in errors', async () => {
    vi.spyOn(wsFactory, 'getServerProxyAgent').mockReturnValue(undefined);
    const secretKey = 'PK_TEST_KEY_12345';
    const secretVal = 'SK_SUPER_SECRET_98765';

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ bars: [{ t: '2026-12-17T14:30:00Z', o: 200, h: 202, l: 199, c: 201, v: 5000 }] }), {
        status: 200,
      }),
    );

    const bars = await alpacaAdapter.fetchKlines({
      symbol: 'AAPL',
      timeframe: '2m',
      limit: 50,
      apiKey: secretKey,
      apiSecret: secretVal,
      feed: 'iex',
    });

    expect(bars).toHaveLength(1);
    const [calledUrl, calledInit] = fetchSpy.mock.calls[0]!;
    expect(String(calledUrl)).toContain('timeframe=2Min');
    expect(String(calledUrl)).toContain('feed=iex');
    expect(String(calledUrl)).not.toContain(secretKey);
    expect(String(calledUrl)).not.toContain(secretVal);
    expect((calledInit?.headers as Record<string, string>)['APCA-API-KEY-ID']).toBe(secretKey);
    expect((calledInit?.headers as Record<string, string>)['APCA-API-SECRET-KEY']).toBe(secretVal);

    // Verify dual redaction on MarketProviderError.toPayload
    const err = new MarketProviderError(
      'AUTH_FAILED',
      `Failed auth for ${secretKey} with ${secretVal}`,
      'alpaca',
      401,
    );
    const payload = err.toPayload(secretKey, secretVal);
    expect(payload.message).not.toContain(secretKey);
    expect(payload.message).not.toContain(secretVal);
  });

  it('completes Alpaca WS connected -> auth -> subscribe(trades) handshake and closes immediately on abort', () => {
    const sent: string[] = [];
    const listeners = new Map<string, Array<(ev: { data?: unknown }) => void>>();
    let closeCount = 0;

    const fakeWs: wsFactory.ServerWebSocketLike = {
      readyState: 1,
      send: (d: string) => sent.push(d),
      close: () => {
        closeCount += 1;
      },
      addEventListener: (type, fn) => {
        const arr = listeners.get(type) ?? [];
        arr.push(fn);
        listeners.set(type, arr);
      },
    };

    vi.spyOn(wsFactory, 'createServerWebSocket').mockReturnValue(fakeWs);

    const ac = new AbortController();
    const events: MarketStreamEvent[] = [];

    startUsStockRelay({
      params: {
        market: 'us_stock',
        provider: 'alpaca',
        symbol: 'AAPL',
        timeframe: '5m',
        apiKey: 'PK_LIVE_KEY',
        apiSecret: 'SK_LIVE_SECRET',
        feed: 'iex',
        upstreamOverrideUrl: 'ws://127.0.0.1:9999/v2/iex',
      },
      signal: ac.signal,
      emit: (e) => events.push(e),
    });

    // 1. Socket opens -> sends auth frame
    for (const fn of listeners.get('open') ?? []) fn({});
    expect(JSON.parse(sent[0]!)).toEqual({
      action: 'auth',
      key: 'PK_LIVE_KEY',
      secret: 'SK_LIVE_SECRET',
    });

    // 2. Server replies authenticated -> sends subscribe(trades) and emits connected
    for (const fn of listeners.get('message') ?? []) {
      fn({ data: JSON.stringify([{ T: 'success', msg: 'authenticated' }]) });
    }
    expect(JSON.parse(sent[1]!)).toEqual({ action: 'subscribe', trades: ['AAPL'] });
    expect(events.some((e) => e.type === 'status' && e.state === 'connected' && e.provider === 'alpaca')).toBe(true);

    // 3. Server sends trade tick -> emits tick_delta
    for (const fn of listeners.get('message') ?? []) {
      fn({ data: JSON.stringify([{ T: 't', S: 'AAPL', p: 329.15, s: 120, t: '2026-12-17T15:00:01Z' }]) });
    }
    const tick = events.find((e) => e.type === 'tick');
    expect(tick).toMatchObject({
      type: 'tick',
      market: 'us_stock',
      symbol: 'AAPL',
      price: 329.15,
      volume: 120,
      volumeMode: 'tick_delta',
    });

    // 4. Client aborts -> immediately closes old WS (single-connection Basic quota safety)
    ac.abort();
    expect(closeCount).toBe(1);
  });
});
