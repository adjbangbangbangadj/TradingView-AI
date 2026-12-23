import { describe, expect, it } from 'vitest';
import { analyzeHarmonicABCD, analyzeHarmonicXABCD } from './harmonicMath';

describe('analyzeHarmonicABCD', () => {
  it('classifies a classic bullish AB=CD pattern', () => {
    // AB = 100->80 (20), BC = 80->92 (12 => 0.600), CD = 92->72 (20 => CD/BC=1.667, CD/AB=1.000)
    const res = analyzeHarmonicABCD([
      { value: 100 },
      { value: 80 },
      { value: 92 },
      { value: 72 },
    ]);
    expect(res.valid).toBe(true);
    expect(res.direction).toBe('bullish');
    expect(res.pattern).toBe('AB=CD');
    expect(res.bcRetrace).toBeCloseTo(0.6, 3);
    expect(res.cdExt).toBeCloseTo(1.667, 3);
    expect(res.cdAbRatio).toBeCloseTo(1.0, 3);
    expect(res.przPrice).toBe(72);
  });

  it('classifies a bearish AB=CD pattern and returns null when ratios are unmatched', () => {
    const bearish = analyzeHarmonicABCD([
      { value: 100 },
      { value: 120 },
      { value: 108 },
      { value: 128 },
    ]);
    expect(bearish.direction).toBe('bearish');
    expect(bearish.pattern).toBe('AB=CD');

    const unmatched = analyzeHarmonicABCD([
      { value: 100 },
      { value: 80 },
      { value: 92 },
      { value: 40 },
    ]);
    expect(unmatched.valid).toBe(true);
    expect(unmatched.pattern).toBeNull();
  });
});

describe('analyzeHarmonicXABCD', () => {
  // Helper: construct bullish pattern from X=100, A=200 (XA=100)
  const bull = (b: number, c: number, d: number) =>
    analyzeHarmonicXABCD([
      { value: 100 },
      { value: 200 },
      { value: b },
      { value: c },
      { value: d },
    ]);

  it('classifies bullish Gartley (B=0.618, C=0.618 AB, D=0.786 XA)', () => {
    const r = bull(138.2, 176.4, 121.4);
    expect(r.direction).toBe('bullish');
    expect(r.pattern).toBe('Gartley');
    expect(r.bXa).toBeCloseTo(0.618, 3);
    expect(r.dXa).toBeCloseTo(0.786, 3);
  });

  it('classifies bullish Bat (B=0.50, C=0.618 AB, D=0.886 XA)', () => {
    const r = bull(150, 180.9, 111.4);
    expect(r.direction).toBe('bullish');
    expect(r.pattern).toBe('Bat');
  });

  it('classifies bullish Butterfly (B=0.786, C=0.618 AB, D=1.272 XA)', () => {
    const r = bull(121.4, 170.0, 72.8);
    expect(r.pattern).toBe('Butterfly');
  });

  it('classifies bullish Crab (B=0.50, C=0.618 AB, D=1.618 XA)', () => {
    const r = bull(150, 180.9, 38.2);
    expect(r.pattern).toBe('Crab');
  });

  it('classifies bullish Deep Crab (B=0.886, C=0.618 AB, D=1.618 XA)', () => {
    const r = bull(111.4, 166.2, 38.2);
    expect(r.pattern).toBe('Deep Crab');
  });

  it('classifies bullish Cypher (B=0.50, C=1.272 XA, D=0.786 XC)', () => {
    // X=100, A=200, C=227.2 (XC=127.2), D=227.2 - 0.786*127.2 = 127.22
    const r = bull(150, 227.2, 127.22);
    expect(r.pattern).toBe('Cypher');
    expect(r.dXc).toBeCloseTo(0.786, 2);
  });

  it('classifies bearish Shark (C=1.272 AB, D=1.00 XA)', () => {
    // Bearish: X=200, A=100 (XA=100), B=150 (AB=50), C=86.4 (BC=63.6 => 1.272), D=200 (D/XA=1.00)
    const r = analyzeHarmonicXABCD([
      { value: 200 },
      { value: 100 },
      { value: 150 },
      { value: 86.4 },
      { value: 200 },
    ]);
    expect(r.direction).toBe('bearish');
    expect(r.pattern).toBe('Shark');
  });

  it('returns null pattern when ratios do not match any classic harmonic', () => {
    const r = bull(110, 120, 115);
    expect(r.valid).toBe(true);
    expect(r.pattern).toBeNull();
    expect(r.ratios.length).toBeGreaterThanOrEqual(4);
  });
});
