import { describe, expect, it } from 'vitest';
import { guardPrice } from './priceGuard';

const ref = { lastClose: 100, visibleLow: 90, visibleHigh: 110 };

describe('guardPrice', () => {
  it('accepts prices within 50% of the last close', () => {
    expect(guardPrice(100, ref)).toBeNull();
    expect(guardPrice(149, ref)).toBeNull();
    expect(guardPrice(51, ref)).toBeNull();
  });
  it('rejects prices beyond the deviation limit', () => {
    const r = guardPrice(200, ref);
    expect(r).toMatchObject({ ok: false });
    expect(r && !r.ok && r.reason).toMatch(/deviates 100\.0%/);
  });
  it('rejects non-positive or non-finite prices', () => {
    expect(guardPrice(0, ref)).toMatchObject({ ok: false });
    expect(guardPrice(Number.NaN, ref)).toMatchObject({ ok: false });
  });
  it('rejects when no data is loaded', () => {
    expect(guardPrice(100, { lastClose: Number.NaN, visibleLow: 0, visibleHigh: 0 })).toMatchObject({ ok: false });
  });
});
