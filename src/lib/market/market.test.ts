import { describe, expect, it } from 'vitest';
import { backoffDelay } from './reconnect';
import { parseKlineRow, parseKlines } from './binanceRest';

describe('backoffDelay', () => {
  it('doubles until the cap', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((a) => backoffDelay(a))).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  });
  it('handles invalid attempts', () => {
    expect(backoffDelay(-1)).toBe(1000);
    expect(backoffDelay(Number.NaN)).toBe(1000);
  });
});

describe('parseKlines', () => {
  it('parses Binance kline rows', () => {
    const row = [1700000000000, '100.5', '101', '99', '100.75', '12.3', 1700000899999, '0', 10, '0', '0', '0'];
    expect(parseKlineRow(row)).toEqual({
      timestamp: 1700000000000,
      open: 100.5,
      high: 101,
      low: 99,
      close: 100.75,
      volume: 12.3,
    });
  });
  it('drops malformed rows and rejects non-arrays', () => {
    expect(parseKlines([[1, 'x', '1', '1', '1', '1'], [1, '1', '1', '1', '1', '1']])).toHaveLength(1);
    expect(() => parseKlines({})).toThrow();
  });
});
