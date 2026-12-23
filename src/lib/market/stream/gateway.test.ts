import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEastmoneyPushData } from './cnAShareRelay';
import {
  buildBinanceCombinedStreamUrl,
  parseBinanceAggTradePayload,
  parseBinanceWsPayload,
  parseOkxWsPayload,
} from './cryptoRelay';
import { handleMarketStreamPost } from './gateway';
import type { UpstreamRelayContext } from './types';

describe('SSE gateway (/api/market/stream) abort cleanup & key isolation', () => {
  afterEach(() => vi.restoreAllMocks());

  it('immediately closes upstream relay on request abort and never logs BYOD keys', async () => {
    const secret = 'finnhub_super_secret_12345';
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const closeFn = vi.fn();
    let capturedCtx: UpstreamRelayContext | null = null;
    const ac = new AbortController();

    const req = new Request('http://localhost/api/market/stream', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-provider-key': secret,
      },
      body: JSON.stringify({
        market: 'us_stock',
        provider: 'finnhub',
        symbol: 'AAPL',
        timeframe: '15m',
      }),
      signal: ac.signal,
    });

    const res = await handleMarketStreamPost(req, (ctx) => {
      capturedCtx = ctx;
      ctx.emit({ type: 'status', state: 'connected', provider: 'finnhub' });
      return { close: closeFn };
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    expect(capturedCtx).not.toBeNull();
    expect(capturedCtx!.params.apiKey).toBe(secret);

    const reader = res.body!.getReader();
    const firstChunk = await reader.read();
    const text = new TextDecoder().decode(firstChunk.value);
    expect(text).toContain('"type":"status"');
    expect(text).not.toContain(secret);

    // Abort client request -> upstream relay MUST be closed synchronously!
    ac.abort();
    expect(closeFn).toHaveBeenCalledTimes(1);
    expect(capturedCtx!.signal.aborted).toBe(true);

    // Zero secret leakage in any console method
    for (const spy of [logSpy, errSpy, warnSpy]) {
      expect(spy.mock.calls.flat().map(String).join(' ')).not.toContain(secret);
    }
  });

  it('rejects invalid payloads with 400', async () => {
    const req = new Request('http://localhost/api/market/stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ market: 'invalid' }),
    });
    expect((await handleMarketStreamPost(req)).status).toBe(400);
  });
});

describe('Upstream wire parsers (Binance / OKX / Eastmoney)', () => {
  it('parses Binance kline WS payload', () => {
    const p = parseBinanceWsPayload(
      { s: 'BTCUSDT', E: 1700000005000, k: { t: 1700000000000, o: '45000', h: '45100', l: '44900', c: '45050', v: '12.5' } },
      'BTCUSDT',
    );
    expect(p).toEqual({
      barTimestamp: 1700000000000,
      barOpen: 45000,
      barHigh: 45100,
      barLow: 44900,
      price: 45050,
      volume: 12.5,
      timestamp: 1700000005000,
    });
  });

  it('parses OKX v5 candle WS payload', () => {
    const p = parseOkxWsPayload({
      arg: { channel: 'candle15m', instId: 'BTC-USDT' },
      data: [['1700000000000', '45000', '45200', '44950', '45120', '34.2', '0', '0', '0']],
    });
    expect(p).toMatchObject({
      barTimestamp: 1700000000000,
      barOpen: 45000,
      barHigh: 45200,
      barLow: 44950,
      price: 45120,
      volume: 34.2,
    });
  });

  it('parses Binance combined-stream aggTrade frames and builds the combined URL', () => {
    const trade = parseBinanceAggTradePayload(
      {
        e: 'aggTrade',
        E: 1797603770616,
        s: 'BTCUSDT',
        p: '44173.79000000',
        q: '0.02277000',
        T: 1797603770615,
      },
      'BTCUSDT',
    );
    expect(trade).toEqual({ price: 44173.79, volume: 0.02277, timestamp: 1797603770616 });
    expect(parseBinanceAggTradePayload({ e: 'aggTrade', s: 'ETHUSDT', p: '1', q: '1', E: 1 }, 'BTCUSDT')).toBeNull();
    expect(parseBinanceAggTradePayload({ e: 'kline', p: '1', q: '1', E: 1 }, 'BTCUSDT')).toBeNull();
    expect(buildBinanceCombinedStreamUrl('BTCUSDT', '1m')).toBe(
      'wss://data-stream.binance.vision/stream?streams=btcusdt@aggTrade/btcusdt@kline_1m',
    );
  });

  it('parses Eastmoney push2 SSE payload scaling f43/100 and f170/100', () => {
    expect(parseEastmoneyPushData({ data: { f43: 151250, f47: 23456, f59: 2, f170: 125 } })).toEqual({
      price: 1512.5,
      decimals: 2,
      dayVolume: 23456,
      priceChangePercent: 1.25,
    });
    expect(parseEastmoneyPushData({ data: { f43: '-' } })).toBeNull();
  });
});
