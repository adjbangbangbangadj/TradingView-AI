import { afterEach, describe, expect, it, vi } from 'vitest';
import { startCommodityRelay, subscribeCommodityRelay } from './commodityRelay';
import type { MarketStreamEvent, UpstreamRelayContext } from './types';

function makeContext(): {
  ctx: UpstreamRelayContext;
  events: MarketStreamEvent[];
  ac: AbortController;
} {
  const events: MarketStreamEvent[] = [];
  const ac = new AbortController();
  const ctx: UpstreamRelayContext = {
    params: {
      market: 'commodity',
      provider: 'eastmoney_commodity',
      symbol: 'XAUUSD',
      timeframe: '1m',
    },
    signal: ac.signal,
    emit: (event) => events.push(event),
  };
  return { ctx, events, ac };
}

const openTime = new Date('2026-12-18T14:00:00.000Z'); // Fri 09:00 New York, market open

describe('commodity relay spot gold fast path', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('streams fresh Swissquote quotes immediately using provider timestamps', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(openTime);
    const { ctx, events } = makeContext();
    let seq = 0;
    const fetchSwissquote = vi.fn(async () => {
      seq += 1;
      return { price: 3600 + seq, timestamp: Date.now(), source: 'swissquote_spot' as const };
    });
    const fetchEastmoney = vi.fn(async () => null);

    const handle = startCommodityRelay(ctx, { fetchSwissquote, fetchEastmoney });
    await vi.advanceTimersByTimeAsync(1);

    expect(fetchSwissquote).toHaveBeenCalledTimes(1);
    expect(fetchEastmoney).not.toHaveBeenCalled();
    expect(events).toContainEqual({
      type: 'status',
      state: 'connected',
      provider: 'swissquote_spot',
      message: '伦敦金（现货黄金） 实时行情（Swissquote 实盘报价）',
    });
    expect(events).toContainEqual({
      type: 'tick',
      market: 'commodity',
      symbol: 'XAUUSD',
      price: 3601,
      timestamp: openTime.getTime(),
      volume: 0,
      volumeMode: 'tick_delta',
    });

    await vi.advanceTimersByTimeAsync(150);
    expect(fetchSwissquote).toHaveBeenCalledTimes(2);
    const ticks = events.filter((e) => e.type === 'tick');
    expect(ticks).toHaveLength(2);
    expect(ticks[1]!.price).toBe(3602);

    handle.close();
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchSwissquote).toHaveBeenCalledTimes(2);
  });

  it('treats a stale Swissquote timestamp as a failure and fails over to Eastmoney', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(openTime);
    const { ctx, events } = makeContext();
    const fetchSwissquote = vi.fn(async () => ({
      price: 9999,
      timestamp: Date.now() - 6_000,
      source: 'swissquote_spot' as const,
    }));
    const fetchEastmoney = vi.fn(async () => ({
      price: 3650.25,
      timestamp: Date.now() - 400,
      priceChangePercent: -1.2,
      source: 'eastmoney_spot' as const,
    }));

    const handle = startCommodityRelay(ctx, { fetchSwissquote, fetchEastmoney });
    await vi.advanceTimersByTimeAsync(5);

    expect(fetchSwissquote).toHaveBeenCalledTimes(1);
    expect(fetchEastmoney).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === 'tick' && e.price === 9999)).toBe(false);
    expect(events).toContainEqual({
      type: 'status',
      state: 'connected',
      provider: 'eastmoney_spot',
      message: '伦敦金（现货黄金） 实时行情（东方财富快照）',
    });
    expect(events).toContainEqual({
      type: 'tick',
      market: 'commodity',
      symbol: 'XAUUSD',
      price: 3650.25,
      timestamp: openTime.getTime() - 400,
      volume: 0,
      volumeMode: 'tick_delta',
      priceChangePercent: -1.2,
    });

    await vi.advanceTimersByTimeAsync(650);
    expect(fetchEastmoney).toHaveBeenCalledTimes(2);
    handle.close();
  });

  it('announces reconnecting then connected when a previously healthy primary fails', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(openTime);
    const { ctx, events } = makeContext();
    let swissquoteUp = true;
    const fetchSwissquote = vi.fn(async () =>
      swissquoteUp
        ? { price: 3601, timestamp: Date.now(), source: 'swissquote_spot' as const }
        : null,
    );
    const fetchEastmoney = vi.fn(async () => ({
      price: 3602,
      timestamp: Date.now(),
      source: 'eastmoney_spot' as const,
    }));

    const handle = startCommodityRelay(ctx, { fetchSwissquote, fetchEastmoney });
    await vi.advanceTimersByTimeAsync(1);
    expect(events.filter((e) => e.type === 'status').at(-1)).toMatchObject({
      state: 'connected',
      provider: 'swissquote_spot',
    });

    swissquoteUp = false;
    await vi.advanceTimersByTimeAsync(160);
    expect(fetchEastmoney).toHaveBeenCalledTimes(1);
    expect(events).toContainEqual({
      type: 'status',
      state: 'reconnecting',
      provider: 'eastmoney_spot',
      message: 'Swissquote 实盘报价 行情暂不可用，已切换至 东方财富快照',
    });
    expect(events.filter((e) => e.type === 'status').at(-1)).toMatchObject({
      state: 'connected',
      provider: 'eastmoney_spot',
    });
    expect(events.filter((e) => e.type === 'tick').map((e) => e.price)).toEqual([3601, 3602]);
    handle.close();
  });

  it('stays quiet and makes no upstream requests while the market is closed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T12:00:00.000Z')); // Saturday
    const { ctx, events } = makeContext();
    const fetchSwissquote = vi.fn(async () => null);
    const fetchEastmoney = vi.fn(async () => null);

    const handle = startCommodityRelay(ctx, { fetchSwissquote, fetchEastmoney });
    await vi.advanceTimersByTimeAsync(5);

    expect(fetchSwissquote).not.toHaveBeenCalled();
    expect(fetchEastmoney).not.toHaveBeenCalled();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'status', state: 'market_closed' });
    handle.close();
  });

  it('bounds concurrency and discards a late response from the same candle', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(openTime);
    const { ctx, events, ac } = makeContext();
    ctx.params.symbol = 'XAGUSD';
    const pending: Array<() => void> = [];
    const fetchSwissquote = vi.fn(async () => {
      const timestamp = Date.now();
      const price = 42 + pending.length;
      await new Promise<void>((resolve) => pending.push(resolve));
      return { price, timestamp, source: 'swissquote_spot' as const };
    });
    startCommodityRelay(ctx, { fetchSwissquote, fetchEastmoney: async () => null });
    await vi.advanceTimersByTimeAsync(400);
    expect(fetchSwissquote).toHaveBeenCalledTimes(2);
    pending[1]!();
    await vi.advanceTimersByTimeAsync(1);
    pending[0]!();
    await vi.advanceTimersByTimeAsync(1);
    expect(events.filter((e) => e.type === 'tick')).toMatchObject([{ symbol: 'XAGUSD', price: 43 }]);
    ac.abort();
    pending[2]!();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchSwissquote).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses a backup for a slow start and cancels it as soon as the primary recovers', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(openTime);
    const { ctx, events } = makeContext();
    let backupSignal: AbortSignal | undefined;
    const handle = startCommodityRelay(ctx, {
      async fetchSwissquote() {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return { price: 3602, timestamp: Date.now(), source: 'swissquote_spot' };
      },
      async fetchEastmoney(_, signal) {
        if (backupSignal) await new Promise((resolve) => setTimeout(resolve, 150));
        backupSignal = signal;
        return { price: 3601, timestamp: Date.now(), source: 'eastmoney_spot' };
      },
    });
    await vi.advanceTimersByTimeAsync(350);
    expect(events.at(-1)).toMatchObject({ type: 'tick', price: 3601 });
    await vi.advanceTimersByTimeAsync(760);
    expect(backupSignal?.aborted).toBe(true);
    expect(events.filter((e) => e.type === 'tick').map((e) => e.price)).toEqual([3601, 3602]);
    handle.close();
  });

  it('shares one public feed across timeframe switches and releases it after the last listener', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(openTime);
    const first = makeContext();
    const second = makeContext();
    second.ctx.params.timeframe = '5m';
    const fetchSwissquote = vi.fn(async () => ({
      price: 3600, timestamp: Date.now(), source: 'swissquote_spot' as const,
    }));
    subscribeCommodityRelay(first.ctx, { fetchSwissquote });
    await vi.advanceTimersByTimeAsync(1);
    first.ac.abort();
    await vi.advanceTimersByTimeAsync(200);
    const handle = subscribeCommodityRelay(second.ctx, { fetchSwissquote });
    expect(fetchSwissquote).toHaveBeenCalledTimes(2);
    expect(first.events).toHaveLength(2);
    expect(second.events).toMatchObject([
      { type: 'status', state: 'connected' },
      { type: 'tick', timestamp: openTime.getTime() + 150 },
    ]);
    handle.close();
    await vi.advanceTimersByTimeAsync(2000);
    expect(vi.getTimerCount()).toBe(0);
  });
});
