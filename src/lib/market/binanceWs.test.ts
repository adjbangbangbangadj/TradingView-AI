import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KlineStream, parseWsKline } from './binanceWs';
import type { Candle, ConnStatus } from '../types';

class FakeWs {
  static instances: FakeWs[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeWs.instances.push(this);
  }
  close() {
    this.closed = true;
  }
}

const candle = (t: number, c = 100): Candle => ({ timestamp: t, open: c, high: c, low: c, close: c, volume: 1 });

function setup() {
  const statuses: ConnStatus[] = [];
  const candles: Candle[] = [];
  const fetchLatest = vi.fn(async () => [candle(1000), candle(2000)]);
  const stream = new KlineStream({
    symbol: 'BTCUSDT',
    timeframe: '15m',
    onCandle: (c) => candles.push(c),
    onStatus: (s) => statuses.push(s),
    fetchLatest,
    WebSocketImpl: FakeWs as unknown as typeof WebSocket,
    connectTimeoutMs: 5000,
    pollIntervalMs: 5000,
  });
  return { stream, statuses, candles, fetchLatest };
}

describe('parseWsKline', () => {
  it('parses kline frames', () => {
    expect(parseWsKline({ k: { t: 1, o: '1', h: '2', l: '0.5', c: '1.5', v: '10' } })).toEqual({
      timestamp: 1,
      open: 1,
      high: 2,
      low: 0.5,
      close: 1.5,
      volume: 10,
    });
    expect(parseWsKline({})).toBeNull();
  });
});

describe('KlineStream', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWs.instances = [];
  });
  afterEach(() => vi.useRealTimers());

  it('uses the correct stream URL and goes live on open', () => {
    const { stream, statuses } = setup();
    stream.connect();
    expect(FakeWs.instances[0]!.url).toBe('wss://data-stream.binance.vision/ws/btcusdt@kline_15m');
    FakeWs.instances[0]!.onopen!();
    expect(statuses).toEqual(['connecting', 'live']);
    stream.close();
  });

  it('falls back to 5s polling when WS times out, then recovers', async () => {
    const { stream, statuses, candles, fetchLatest } = setup();
    stream.connect();
    await vi.advanceTimersByTimeAsync(5000); // connect timeout
    expect(statuses).toContain('polling');
    expect(FakeWs.instances[0]!.closed).toBe(true);
    expect(fetchLatest).toHaveBeenCalledTimes(1);
    expect(candles.map((c) => c.timestamp)).toEqual([1000, 2000]);

    await vi.advanceTimersByTimeAsync(1000); // backoff(0)=1s -> WS retry
    expect(FakeWs.instances).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(4000); // poll tick at 5s
    expect(fetchLatest).toHaveBeenCalledTimes(2);

    FakeWs.instances[1]!.onopen!();
    expect(statuses.at(-1)).toBe('live');
    const calls = fetchLatest.mock.calls.length; // includes gap fill
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchLatest.mock.calls.length).toBe(calls); // polling stopped
    stream.close();
    expect(statuses.at(-1)).toBe('offline');
  });

  it('emits WS candles and ignores out-of-order ones', () => {
    const { stream, candles } = setup();
    stream.connect();
    const ws = FakeWs.instances[0]!;
    ws.onopen!();
    const frame = (t: number) => ({ data: JSON.stringify({ k: { t, o: '1', h: '1', l: '1', c: '1', v: '1' } }) });
    ws.onmessage!(frame(3000));
    ws.onmessage!(frame(3000));
    ws.onmessage!(frame(2000));
    expect(candles.map((c) => c.timestamp)).toEqual([3000, 3000]);
    stream.close();
  });

  it('reconnects after a live connection drops', async () => {
    const { stream, statuses } = setup();
    stream.connect();
    FakeWs.instances[0]!.onopen!();
    FakeWs.instances[0]!.onclose!();
    expect(statuses.at(-1)).toBe('polling');
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeWs.instances).toHaveLength(2);
    stream.close();
  });
});
