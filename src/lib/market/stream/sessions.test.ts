import { describe, expect, it } from 'vitest';
import { getMarketSession } from './sessions';

describe('getMarketSession', () => {
  it('treats crypto as 24/7 open even on weekends', () => {
    expect(getMarketSession('crypto', Date.parse('2026-12-19T03:00:00Z'))).toBe('open');
  });

  it('accurately detects CN A-share open, lunch break, after-hours, and weekend', () => {
    // 2026-12-17 is Thursday
    expect(getMarketSession('cn_a_share', Date.parse('2026-12-17T09:14:00+08:00'))).toBe('closed');
    expect(getMarketSession('cn_a_share', Date.parse('2026-12-17T09:30:00+08:00'))).toBe('open');
    expect(getMarketSession('cn_a_share', Date.parse('2026-12-17T12:00:00+08:00'))).toBe('closed'); // lunch break
    expect(getMarketSession('cn_a_share', Date.parse('2026-12-17T14:15:00+08:00'))).toBe('open');
    expect(getMarketSession('cn_a_share', Date.parse('2026-12-17T15:05:00+08:00'))).toBe('closed');
    // 2026-12-19 is Saturday
    expect(getMarketSession('cn_a_share', Date.parse('2026-12-19T10:00:00+08:00'))).toBe('closed');
  });

  it('accurately detects US stock regular, extended, and closed sessions (EST & EDT)', () => {
    // 2026-12-17 (Thu, EST = UTC-5)
    expect(getMarketSession('us_stock', Date.parse('2026-12-17T12:00:00Z'))).toBe('extended'); // 07:00 NY pre-market
    expect(getMarketSession('us_stock', Date.parse('2026-12-17T15:00:00Z'))).toBe('open'); // 10:00 NY regular
    expect(getMarketSession('us_stock', Date.parse('2026-12-17T22:00:00Z'))).toBe('extended'); // 17:00 NY post-market
    expect(getMarketSession('us_stock', Date.parse('2026-12-18T02:00:00Z'))).toBe('closed'); // 21:00 NY closed
    // 2026-07-16 (Thu, EDT = UTC-4): 13:30Z = 09:30 NY open
    expect(getMarketSession('us_stock', Date.parse('2026-07-16T13:30:00Z'))).toBe('open');
    // Saturday
    expect(getMarketSession('us_stock', Date.parse('2026-12-19T15:00:00Z'))).toBe('closed');
  });
});
