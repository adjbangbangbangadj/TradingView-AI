import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchEastmoneyPush2Json,
  noteEastmoneyPush2Host,
  openEastmoneyPush2Stream,
} from './eastmoneyPush2';

describe('Eastmoney push2 mirror failover', () => {
  beforeEach(() => noteEastmoneyPush2Host(null));
  afterEach(() => {
    vi.restoreAllMocks();
    noteEastmoneyPush2Host(null);
  });

  it('skips an unreachable mirror for JSON snapshots and remembers the healthy one', async () => {
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('82.push2.eastmoney.com')) throw new TypeError('socket reset');
      return new Response(JSON.stringify({ rc: 0, data: { f43: 363681 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const signal = new AbortController().signal;
    const first = await fetchEastmoneyPush2Json('/api/qt/stock/get?secid=122.XAU', { signal, headers: {} });
    expect(first).toMatchObject({
      host: '7.push2.eastmoney.com',
      data: { rc: 0, data: { f43: 363681 } },
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('82.push2.eastmoney.com');
    expect(calls[1]).toContain('7.push2.eastmoney.com');

    calls.length = 0;
    const second = await fetchEastmoneyPush2Json('/api/qt/stock/get?secid=122.XAU', { signal, headers: {} });
    expect(second?.host).toBe('7.push2.eastmoney.com');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('7.push2.eastmoney.com');
  });

  it('opens SSE from the next mirror when the first mirror resets the connection', async () => {
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('82.push2.eastmoney.com')) throw new TypeError('socket reset');
      return new Response('data: {"rc":0,"data":{"f43":151250}}\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      });
    });

    const opened = await openEastmoneyPush2Stream('/api/qt/stock/sse?secid=1.600519', {
      signal: new AbortController().signal,
      headers: { Accept: 'text/event-stream' },
    });
    expect(opened?.host).toBe('7.push2.eastmoney.com');
    expect(calls).toHaveLength(2);
    expect(await opened!.res.text()).toContain('151250');
  });
});
