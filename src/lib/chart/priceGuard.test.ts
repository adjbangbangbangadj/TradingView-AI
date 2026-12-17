import { describe, expect, it } from 'vitest';
import { guardDynamicIndicatorLabel, guardPrice } from './priceGuard';

const ref = { lastClose: 100, visibleLow: 90, visibleHigh: 110 };

describe('guardDynamicIndicatorLabel', () => {
  it('blocks dynamic moving-average / band indicator labels', () => {
    for (const label of ['EMA20', '支撑 S1（EMA20）', '支撑 S4（EMA50）', 'MA60 支撑', 'BOLL上轨', 'SMA200', 'VWAP', '均线支撑', '布林中轨']) {
      const r = guardDynamicIndicatorLabel(label);
      expect(r, `expected "${label}" to be rejected`).toMatchObject({ ok: false });
      expect(r && !r.ok && r.reason).toContain('addIndicator');
    }
  });

  it('allows legitimate static support/resistance and trade labels', () => {
    for (const label of ['支撑 S1', '阻力 R1（前高）', '支撑 S2（摆动低点）', 'DEMAND ZONE', 'MAX 高点', 'SMALL', 'MARK', 'Entry', 'SL', 'TP1']) {
      expect(guardDynamicIndicatorLabel(label), `expected "${label}" to pass`).toBeNull();
    }
  });
});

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
