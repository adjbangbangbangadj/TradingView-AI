/**
 * Pure, deterministic harmonic pattern ratio computation & classification engine (DOM-free).
 * Supports 4-point ABCD and 5-point XABCD (Gartley, Bat, Butterfly, Crab, Deep Crab, Cypher, Shark).
 */

export type HarmonicDirection = 'bullish' | 'bearish';

export type HarmonicPatternName =
  | 'Gartley'
  | 'Bat'
  | 'Butterfly'
  | 'Crab'
  | 'Deep Crab'
  | 'Cypher'
  | 'Shark'
  | 'AB=CD';

export interface HarmonicPoint {
  timestamp?: number;
  dataIndex?: number;
  value: number;
}

export interface HarmonicABCDResult {
  valid: boolean;
  direction: HarmonicDirection;
  pattern: 'AB=CD' | null;
  bcRetrace: number;
  cdExt: number;
  cdAbRatio: number;
  przPrice: number;
  ratios: Array<{ id: string; label: string; value: number }>;
}

export interface HarmonicXABCDResult {
  valid: boolean;
  direction: HarmonicDirection;
  pattern: Exclude<HarmonicPatternName, 'AB=CD'> | null;
  bXa: number;
  cAb: number;
  dBc: number;
  dXa: number;
  cXa: number | null;
  dXc: number | null;
  przPrice: number;
  ratios: Array<{ id: string; label: string; value: number }>;
}

function inRange(v: number, lo: number, hi: number): boolean {
  return Number.isFinite(v) && v >= lo && v <= hi;
}

export function fmtRatio(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '--';
  return v.toFixed(3);
}

/**
 * 4-point ABCD harmonic ratio & symmetry classifier.
 */
export function analyzeHarmonicABCD(
  points: readonly [HarmonicPoint, HarmonicPoint, HarmonicPoint, HarmonicPoint],
): HarmonicABCDResult {
  const [A, B, C, D] = points;
  const ab = Math.abs(B.value - A.value);
  const bc = Math.abs(C.value - B.value);
  const cd = Math.abs(D.value - C.value);

  const direction: HarmonicDirection = D.value <= C.value ? 'bullish' : 'bearish';

  if (ab <= 1e-12 || bc <= 1e-12) {
    return {
      valid: false,
      direction,
      pattern: null,
      bcRetrace: NaN,
      cdExt: NaN,
      cdAbRatio: NaN,
      przPrice: D.value,
      ratios: [],
    };
  }

  const bcRetrace = bc / ab;
  const cdExt = cd / bc;
  const cdAbRatio = cd / ab;

  // Classic AB=CD alternating geometry check
  const alternating =
    direction === 'bullish'
      ? B.value < A.value && C.value > B.value && D.value < C.value
      : B.value > A.value && C.value < B.value && D.value > C.value;

  const isAbcd =
    alternating &&
    inRange(bcRetrace, 0.36, 0.90) &&
    inRange(cdExt, 1.10, 2.65) &&
    inRange(cdAbRatio, 0.88, 1.12);

  return {
    valid: true,
    direction,
    pattern: isAbcd ? 'AB=CD' : null,
    bcRetrace,
    cdExt,
    cdAbRatio,
    przPrice: D.value,
    ratios: [
      { id: 'BC/AB', label: 'C/AB', value: bcRetrace },
      { id: 'CD/BC', label: 'D/BC', value: cdExt },
      { id: 'CD/AB', label: 'CD/AB', value: cdAbRatio },
    ],
  };
}

/**
 * 5-point XABCD harmonic ratio & classical pattern classifier.
 * Checks Deep Crab -> Crab -> Butterfly -> Bat -> Gartley -> Cypher -> Shark in precision order.
 */
export function analyzeHarmonicXABCD(
  points: readonly [HarmonicPoint, HarmonicPoint, HarmonicPoint, HarmonicPoint, HarmonicPoint],
): HarmonicXABCDResult {
  const [X, A, B, C, D] = points;
  const xa = Math.abs(A.value - X.value);
  const ab = Math.abs(B.value - A.value);
  const bc = Math.abs(C.value - B.value);
  const cd = Math.abs(D.value - C.value);
  const xc = Math.abs(C.value - X.value);
  const xd = Math.abs(D.value - A.value);

  // Bullish: X is low, A is high (D forms bullish PRZ near/below X); Bearish: X is high, A is low
  const direction: HarmonicDirection = A.value >= X.value ? 'bullish' : 'bearish';

  if (xa <= 1e-12 || ab <= 1e-12 || bc <= 1e-12) {
    return {
      valid: false,
      direction,
      pattern: null,
      bXa: NaN,
      cAb: NaN,
      dBc: NaN,
      dXa: NaN,
      cXa: null,
      dXc: null,
      przPrice: D.value,
      ratios: [],
    };
  }

  const bXa = ab / xa;
  const cAb = bc / ab;
  const dBc = cd / bc;
  const dXa = xd / xa;
  const cXa = Math.abs(C.value - X.value) / xa;
  const dXc = xc > 1e-12 ? cd / xc : null;

  const isAlternating =
    direction === 'bullish'
      ? A.value > X.value && B.value < A.value && C.value > B.value && D.value < C.value
      : A.value < X.value && B.value > A.value && C.value < B.value && D.value > C.value;

  let pattern: Exclude<HarmonicPatternName, 'AB=CD'> | null = null;

  if (isAlternating) {
    // Check Cypher first (C extends beyond A: C/XA in 1.13–1.45, D/XC ≈ 0.786)
    if (
      inRange(bXa, 0.36, 0.64) &&
      inRange(cXa, 1.10, 1.48) &&
      dXc !== null &&
      inRange(dXc, 0.72, 0.85)
    ) {
      pattern = 'Cypher';
    } else if (
      inRange(bXa, 0.83, 0.94) &&
      inRange(cAb, 0.36, 0.90) &&
      inRange(dXa, 1.54, 1.70)
    ) {
      pattern = 'Deep Crab';
    } else if (
      inRange(bXa, 0.36, 0.66) &&
      inRange(cAb, 0.36, 0.90) &&
      inRange(dXa, 1.54, 1.70)
    ) {
      pattern = 'Crab';
    } else if (
      inRange(bXa, 0.73, 0.84) &&
      inRange(cAb, 0.36, 0.90) &&
      inRange(dXa, 1.22, 1.66)
    ) {
      pattern = 'Butterfly';
    } else if (
      inRange(bXa, 0.36, 0.54) &&
      inRange(cAb, 0.36, 0.90) &&
      inRange(dXa, 0.83, 0.94)
    ) {
      pattern = 'Bat';
    } else if (
      inRange(bXa, 0.56, 0.67) &&
      inRange(cAb, 0.36, 0.90) &&
      inRange(dXa, 0.73, 0.84)
    ) {
      pattern = 'Gartley';
    } else if (
      inRange(cAb, 1.10, 1.66) &&
      inRange(dXa, 0.84, 1.18)
    ) {
      pattern = 'Shark';
    }
  }

  return {
    valid: true,
    direction,
    pattern,
    bXa,
    cAb,
    dBc,
    dXa,
    cXa,
    dXc,
    przPrice: D.value,
    ratios: [
      { id: 'B/XA', label: 'B/XA', value: bXa },
      { id: 'C/AB', label: 'C/AB', value: cAb },
      { id: 'D/BC', label: 'D/BC', value: dBc },
      { id: 'D/XA', label: 'D/XA', value: dXa },
      ...(pattern === 'Cypher' && dXc !== null
        ? [{ id: 'D/XC', label: 'D/XC', value: dXc }]
        : []),
    ],
  };
}
