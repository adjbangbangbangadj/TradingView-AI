import { afterEach, describe, expect, it, vi } from 'vitest';
import { commodityAdapter } from '../adapters/commodityAdapter';
import { LiveCandleAggregator } from '../liveAggregator';
import { startSpotBars, subscribeCommodityChart } from './spotChartRelay';
import * as relay from './commodityRelay';
import type { MarketStreamEvent } from './types';

const timestamp = Date.parse('2026-12-18T22:52:00+08:00');
const bar = { timestamp, open: 3631.46, high: 3632.64, low: 3630.15, close: 3631.63, volume: 0 };

describe('single-source spot candles', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('finalizes the previous bar before moving on and rejects a late response', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(timestamp + 59_600);
    const events: MarketStreamEvent[] = [];
    const next = { ...bar, timestamp: timestamp + 60_000, open: 3631.93, close: 3631.06 };
    const load = vi.fn()
      .mockResolvedValueOnce([{ ...bar, close: 3631.56, low: 3630.9 }])
      .mockResolvedValueOnce([bar, next])
      .mockResolvedValueOnce([{ ...bar, close: 3600 }]);
    const handle = startSpotBars('XAUUSD', '1m', e => events.push(e), load);
    await vi.advanceTimersByTimeAsync(1750);
    const ticks = events.filter(e => e.type === 'tick');
    const agg = new LiveCandleAggregator({ market: 'commodity', timeframe: '1m', seedCandle: null });
    expect(ticks.map(e => agg.applyTick(e))).toEqual([
      { ...bar, close: 3631.56, low: 3630.9 }, bar, next,
    ]);
    expect(events.at(-1)).toMatchObject({ type: 'status', state: 'reconnecting' });
    handle.close();
    await vi.advanceTimersByTimeAsync(5000);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('keeps fast midpoints separate from candles and shares the bar feed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(timestamp + 10_000);
    const load = vi.spyOn(commodityAdapter, 'fetchKlines').mockResolvedValue([bar]);
    vi.spyOn(relay, 'subscribeCommodityRelay').mockImplementation(({ emit }) => {
      emit({ type: 'status', state: 'connected', provider: 'swissquote_spot' });
      emit({ type: 'tick', market: 'commodity', symbol: 'XAUUSD', price: 3700,
        timestamp: Date.now(), volumeMode: 'tick_delta' });
      return { close() {} };
    });
    const events: MarketStreamEvent[] = [];
    const ac = new AbortController();
    const params = { market: 'commodity', provider: 'eastmoney_commodity', symbol: 'XAUUSD', timeframe: '1m' } as const;
    const first = subscribeCommodityChart({ params, signal: ac.signal, emit: e => events.push(e) });
    await vi.advanceTimersByTimeAsync(1);
    const second: MarketStreamEvent[] = [];
    subscribeCommodityChart({ params, signal: ac.signal, emit: e => second.push(e) });
    expect(second[0]).toMatchObject({ type: 'spot_reference', price: 3700 });
    expect(second.slice(1)).toEqual(events.slice(1));
    expect(load).toHaveBeenCalledTimes(1);
    expect(events).toMatchObject([
      { type: 'spot_reference', price: 3700 },
      { type: 'status', provider: 'eastmoney_commodity' },
      { type: 'tick', volumeMode: 'bar_replace', barHigh: bar.high, price: bar.close },
    ]);
    first.close();
    await vi.advanceTimersByTimeAsync(900);
    expect(load).toHaveBeenCalledTimes(2);
    ac.abort();
    await vi.advanceTimersByTimeAsync(1000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not manufacture a candle when history is unavailable', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(timestamp);
    const events: MarketStreamEvent[] = [];
    const handle = startSpotBars('XAGUSD', '1m', e => events.push(e), async () => []);
    await vi.advanceTimersByTimeAsync(1);
    expect(events).toMatchObject([{ type: 'status', state: 'reconnecting' }]);
    handle.close();
  });
});
