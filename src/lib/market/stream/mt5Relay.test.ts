import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeSymbolForMarket } from '../catalog';
import { LiveCandleAggregator } from '../liveAggregator';
import { useMarketStore } from '../../store/marketStore';
import { startMt5Relay } from './mt5Relay';
import type { MarketStreamEvent } from './types';

const time = Date.UTC(2026, 11, 18, 15, 5);
const bar = { timestamp: time, open: 101, high: 103, low: 100, close: 102, volume: 51 };
const params = { market: 'mt5', provider: 'mt5', symbol: 'XAUUSD.c', timeframe: '1m', lastBarTime: time } as const;
function setup(read: Parameters<typeof startMt5Relay>[1]) {
  vi.useFakeTimers();
  vi.setSystemTime(time + 60000);
  const events: MarketStreamEvent[] = [];
  const ac = new AbortController();
  startMt5Relay({ params, emit: e => events.push(e), signal: ac.signal }, read);
  return { events, ac };
}

describe('MT5 terminal snapshots', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('preserves broker symbol suffixes and rejects commands', () => {
    expect(normalizeSymbolForMarket('mt5', 'xauusd.C')).toBe('XAUUSD.c');
    expect(normalizeSymbolForMarket('mt5', 'CL-OIL.c')).toBe('CL-OIL.c');
    expect(normalizeSymbolForMarket('mt5', 'audJPY.pro')).toBe('audJPY.pro');
    expect(normalizeSymbolForMarket('mt5', '../quotes')).toBeNull();
  });
  it('reconciles extrema and tick volume before rolling, skipping identical snapshots', async () => {
    const next = { ...bar, timestamp: time + 60000, volume: 1 };
    const read = vi.fn().mockResolvedValue({ bars: [bar, next], tickTime: next.timestamp, mode: 'Bid' });
    const { events, ac } = setup(read);
    await vi.advanceTimersByTimeAsync(120);
    ac.abort();
    await vi.advanceTimersByTimeAsync(500);
    expect(read).toHaveBeenCalledTimes(3);
    const agg = new LiveCandleAggregator({ market: 'mt5', timeframe: '1m', seedCandle: { ...bar, volume: 13, high: 102 } });
    expect(events.filter(e => e.type === 'tick').map(e => agg.applyTick(e))).toEqual([bar, next]);
  });
  it('backs off without inventing ticks and replays only missing periods on recovery', async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
      bars: [{ ...bar, timestamp: time - 60000 }, bar], tickTime: time + 60000, mode: 'Bid',
    });
    const { events, ac } = setup(read);
    await vi.advanceTimersByTimeAsync(510);
    ac.abort();
    expect(events).toMatchObject([{ state: 'reconnecting' }, { state: 'connected' }, { barTimestamp: time }]);
  });
  it('reports the weekend after a successful Friday quote and resumes on the first fresh read', async () => {
    vi.useFakeTimers();
    const friday = Date.UTC(2026, 11, 18, 21, 56, 59);
    const open = Date.UTC(2026, 11, 20, 23, 1);
    vi.setSystemTime(open - 2500);
    const states: string[] = [];
    const ac = new AbortController();
    const read = vi.fn().mockResolvedValueOnce({
      bars: [{ ...bar, timestamp: friday - 59000 }], tickTime: friday, mode: 'Bid',
    }).mockResolvedValue({
      bars: [{ ...bar, timestamp: open }], tickTime: open, mode: 'Bid',
    });
    try {
      startMt5Relay({ params, signal: ac.signal, emit: event => {
        if (event.type === 'status') states.push(event.state);
      } }, read);
      await vi.advanceTimersByTimeAsync(2400);
      expect(states).toEqual(['market_closed']);
      await vi.advanceTimersByTimeAsync(100);
      expect(states).toEqual(['market_closed', 'connected']);
    } finally {
      ac.abort();
      vi.useRealTimers();
    }
  });

  it('does not mark a stale crypto quote or a disconnected terminal as closed on Saturday', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 19, 6));
    const friday = Date.UTC(2026, 11, 18, 21, 56, 59);
    const states: string[] = [];
    const ac = new AbortController();
    const read = vi.fn().mockResolvedValueOnce({
      bars: [{ ...bar, timestamp: friday - 59000 }], tickTime: friday, mode: 'Bid',
    }).mockRejectedValue(new Error('offline'));
    try {
      for (const symbol of ['BTCUSD.c', 'XAUUSD.c']) {
        startMt5Relay({ params: { ...params, symbol }, signal: ac.signal, emit: event => {
          if (event.type === 'status') states.push(event.state);
        } }, read);
      }
      await vi.advanceTimersByTimeAsync(20);
      expect(states).toEqual(['reconnecting', 'reconnecting']);
    } finally {
      ac.abort();
      vi.useRealTimers();
    }
  });

  it('never marks stale terminal data as live', async () => {
    const { events, ac } = setup(vi.fn().mockResolvedValue({ bars: [bar], tickTime: time, mode: 'Bid' }));
    await vi.advanceTimersByTimeAsync(100);
    ac.abort();
    expect(events.filter(e => e.type === 'status')).toMatchObject([{ state: 'reconnecting' }]);
  });

  it('marks Christmas Eve early-close quotes and broker tradeDisabled symbols as market_closed instead of reconnecting', async () => {
    vi.useFakeTimers();
    // Dec 24 2026 18:44:59Z (13:44:59 NY CME early close) observed on Dec 25 2026 07:55Z
    const xmasEveClose = Date.parse('2026-12-24T18:44:59Z');
    const xmasDayNow = Date.parse('2026-12-25T07:55:00Z');
    vi.setSystemTime(xmasDayNow);

    const xauEvents: MarketStreamEvent[] = [];
    const ac1 = new AbortController();
    startMt5Relay(
      {
        params: { ...params, symbol: 'XAUUSD.c', lastBarTime: xmasEveClose - 900_000 },
        signal: ac1.signal,
        emit: (e) => xauEvents.push(e),
      },
      vi.fn().mockResolvedValue({
        bars: [{ ...bar, timestamp: xmasEveClose - 900_000 }],
        tickTime: xmasEveClose,
        mode: 'Bid',
        digits: 2,
      }),
    );
    await vi.advanceTimersByTimeAsync(60);
    ac1.abort();
    expect(xauEvents.find((e) => e.type === 'status')).toMatchObject({
      type: 'status',
      state: 'market_closed',
      provider: 'mt5',
      message: expect.stringContaining('圣诞节休市'),
    });

    // Unscheduled broker halt (`tradeDisabled: true`) on a custom non-crypto symbol also reports market_closed
    const normalWed = Date.parse('2026-11-26T19:30:00Z'); // US Thanksgiving early close
    vi.setSystemTime(normalWed);
    const customEvents: MarketStreamEvent[] = [];
    const ac2 = new AbortController();
    startMt5Relay(
      {
        params: { ...params, symbol: 'NAS100', lastBarTime: normalWed - 3600_000 },
        signal: ac2.signal,
        emit: (e) => customEvents.push(e),
      },
      vi.fn().mockResolvedValue({
        bars: [{ ...bar, timestamp: normalWed - 3600_000 }],
        tickTime: normalWed - 3600_000,
        mode: 'Bid',
        digits: 2,
        tradeDisabled: true,
        terminalLive: true,
      }),
    );
    await vi.advanceTimersByTimeAsync(60);
    ac2.abort();
    expect(customEvents.find((e) => e.type === 'status')).toMatchObject({
      type: 'status',
      state: 'market_closed',
    });
  });
  it('keeps the current price when clicking the already active symbol or timeframe', () => {
    const old = useMarketStore.getState();
    try {
      useMarketStore.setState({ market: 'mt5', symbol: params.symbol, timeframe: '1m', lastPrice: 102, liveCandle: bar });
      old.setSymbol(params.symbol);
      old.setTimeframe(params.timeframe);
      expect(useMarketStore.getState().liveCandle).toEqual(bar);
      old.setSymbol('XAGUSD.c');
      expect(useMarketStore.getState().lastPrice).toBeNull();
    } finally { useMarketStore.setState(old, true); }
  });
});
