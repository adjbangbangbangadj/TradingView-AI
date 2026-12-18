import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearEastmoneyUsSecidCache,
  getEastmoneyUsSecidCacheSize,
  resolveEastmoneyUsSecid,
  toEastmoneyUsCode,
} from './eastmoneyUsSecid';

describe('eastmoneyUsSecid resolver & cache', () => {
  afterEach(() => {
    clearEastmoneyUsSecidCache();
    vi.restoreAllMocks();
  });

  it('resolves built-in high-frequency US stocks and ETFs with zero network calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const aapl = await resolveEastmoneyUsSecid('aapl');
    expect(aapl.secid).toBe('105.AAPL');
    expect(aapl.marketPrefix).toBe('105');

    const tsm = await resolveEastmoneyUsSecid('TSM');
    expect(tsm.secid).toBe('106.TSM');
    expect(tsm.marketPrefix).toBe('106');

    const spy = await resolveEastmoneyUsSecid('SPY');
    expect(spy.secid).toBe('107.SPY');
    expect(spy.marketPrefix).toBe('107');

    const brkb = await resolveEastmoneyUsSecid('brk.b');
    expect(brkb.secid).toBe('106.BRK_B');
    expect(toEastmoneyUsCode('BRK.B')).toBe('BRK_B');

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('queries Eastmoney searchapi on cache miss and caches result for subsequent lookups', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          QuotationCodeTable: {
            Data: [
              {
                Code: 'SNOW',
                Name: 'Snowflake',
                Classify: 'UsStock',
                MktNum: '106',
                QuoteID: '106.SNOW',
              },
            ],
          },
        }),
        { status: 200 },
      ),
    );

    const first = await resolveEastmoneyUsSecid('SNOW');
    expect(first.secid).toBe('106.SNOW');
    expect(first.displayName).toBe('Snowflake');
    expect(getEastmoneyUsSecidCacheSize()).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Second call hits in-memory cache (0 additional fetch)
    const second = await resolveEastmoneyUsSecid('snow');
    expect(second.secid).toBe('106.SNOW');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back to ordered 105 -> 106 -> 107 prefix probe when searchapi returns empty', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      // searchapi returns empty
      .mockResolvedValueOnce(new Response(JSON.stringify({ QuotationCodeTable: { Data: null } }), { status: 200 }))
      // 105.BF_B returns empty
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: null }), { status: 200 }))
      // 106.BF_B returns valid kline
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: { name: '百富门-B', klines: ['2026-12-17,40.0,41.0,41.5,39.8,1000'] },
          }),
          { status: 200 },
        ),
      );

    const res = await resolveEastmoneyUsSecid('BF.B');
    expect(res.secid).toBe('106.BF_B');
    expect(res.displayName).toBe('百富门-B');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
});
