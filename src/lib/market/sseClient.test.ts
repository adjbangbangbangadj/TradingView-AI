import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarketSseClient } from './sseClient';
import type { MarketStreamEvent } from './stream/types';

function makeSseStream(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
}

describe('MarketSseClient error isolation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs onEvent callback exceptions via console.error without wedging subsequent ticks, while ignoring malformed JSON', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        makeSseStream([
          'data: {broken-json\n\n',
          'data: {"type":"tick","market":"crypto","symbol":"BTCUSDT","price":48000,"timestamp":1000,"volume":1,"volumeMode":"tick_delta"}\n\n',
          'data: {"type":"tick","market":"crypto","symbol":"BTCUSDT","price":48100,"timestamp":1001,"volume":2,"volumeMode":"tick_delta"}\n\n',
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );

    const received: MarketStreamEvent[] = [];
    let callCount = 0;
    const client = new MarketSseClient({
      params: { market: 'crypto', provider: 'binance', symbol: 'BTCUSDT', timeframe: '15m' },
      onEvent: (ev) => {
        callCount += 1;
        if (callCount === 1) {
          throw new Error('simulated subscriber crash');
        }
        received.push(ev);
      },
    });

    client.connect();
    await vi.waitFor(() => {
      expect(received).toHaveLength(1);
    });
    client.close();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    // Malformed JSON did not log console.error; the 1st valid tick threw and WAS logged with event.type=tick
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(String(errSpy.mock.calls[0]?.[0])).toContain('event.type=tick');
    // 2nd valid tick still flowed cleanly after the exception!
    expect(received[0]).toMatchObject({ type: 'tick', price: 48100 });
  });
});
