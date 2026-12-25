import { describe, expect, it } from 'vitest';
import type { MarketType } from '../../types';
import { formatRemaining, nextOpen } from './nextOpen';

describe('regular session countdown', () => {
  const cases: [MarketType, string, string, string][] = [
    ['mt5', 'XAUUSD.c', '2026-12-19T06:00Z', '2026-12-20T23:01Z'],
    ['mt5', 'XAGUSD.c', '2026-12-20T23:00Z', '2026-12-20T23:01Z'],
    ['mt5', 'EURUSD', '2026-12-19T06:00Z', '2026-12-20T22:01Z'],
    ['mt5', 'USOUSD.c', '2026-12-19T06:00Z', '2026-12-20T23:00Z'],
    ['mt5', 'CL-OIL.c', '2026-12-19T06:00Z', '2026-12-20T23:00Z'],
    ['mt5', 'UKOUSD.c', '2026-12-21T23:00Z', '2026-12-22T01:00Z'],
    ['mt5', 'UKOUSD.c', '2026-03-07T12:00Z', '2026-03-08T23:00Z'],
    ['mt5', 'GBPUSD', '2026-03-07T12:00Z', '2026-03-08T21:01Z'],
    ['mt5', 'USDJPY', '2026-10-31T12:00Z', '2026-11-01T22:01Z'],
    ['mt5', 'XAUUSD.c', '2026-12-21T21:58Z', '2026-12-21T23:01Z'],
    ['mt5', 'EURUSD', '2026-12-21T21:59Z', '2026-12-21T22:01Z'],
    // Christmas Eve 13:45 NY early close -> Christmas Day Fri Dec 25 -> Sunday Dec 27 reopen
    ['mt5', 'XAUUSD.c', '2026-12-25T07:55Z', '2026-12-27T23:01Z'],
    ['mt5', 'USOUSD.c', '2026-12-24T19:00Z', '2026-12-27T23:00Z'],
    ['mt5', 'EURUSD', '2026-12-25T07:55Z', '2026-12-27T22:01Z'],
    // New Year's Day Fri Jan 1 2027 -> Sunday Jan 3 2027 reopen
    ['mt5', 'XAUUSD.c', '2027-01-01T10:00Z', '2027-01-03T23:01Z'],
    // Good Friday Apr 3 2026 -> Sunday Apr 5 2026 reopen (EDT = UTC-4 -> 18:01 EDT = 22:01Z)
    ['mt5', 'XAUUSD.c', '2026-04-03T15:00Z', '2026-04-05T22:01Z'],
    ['cn_a_share', '600519', '2026-12-21T04:00Z', '2026-12-21T05:00Z'],
    ['cn_a_share', '600519', '2026-12-19T06:00Z', '2026-12-21T01:15Z'],
    ['index_futures', 'IF', '2026-12-19T06:00Z', '2026-12-21T01:30Z'],
    ['index_futures', 'HSI', '2026-12-21T08:46Z', '2026-12-21T09:15Z'],
    ['index_futures', 'NQ', '2026-12-19T06:00Z', '2026-12-20T23:00Z'],
    ['us_stock', 'AAPL', '2026-12-19T06:00Z', '2026-12-21T09:00Z'],
    ['commodity', 'GC', '2026-12-19T06:00Z', '2026-12-20T23:00Z'],
  ];
  it.each(cases)('%s %s at %s reopens at %s', (market, symbol, now, opening) => {
    const target = Date.parse(opening);
    expect(nextOpen(market, symbol, Date.parse(now))).toBe(target);
    expect(nextOpen(market, symbol, target - 1)).toBe(target);
    expect(nextOpen(market, symbol, target)).toBeNull();
  });

  it('does not assume a weekly break for crypto or unsupported contracts', () => {
    const sat = Date.parse('2026-12-19T06:00Z');
    expect(nextOpen('crypto', 'BTCUSDT', sat)).toBeNull();
    expect(nextOpen('mt5', 'BTCUSD.c', sat)).toBeNull();
    expect(nextOpen('mt5', 'XAUUSD247', sat)).toBeNull();
  });

  it('rounds up the final second and never wraps into negative time', () => {
    expect(formatRemaining(86_401_000)).toBe('1天 00:00:01');
    expect(formatRemaining(1)).toBe('00:00:01');
    expect(formatRemaining(-1)).toBe('00:00:00');
  });
});
