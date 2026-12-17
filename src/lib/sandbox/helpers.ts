import { atr, ema, rsi, sma, type Series } from '../indicators/core';
import type { SandboxHelpers } from './types';

export function highest(values: readonly number[], period: number): Series {
  if (!Number.isInteger(period) || period <= 0) throw new Error('period must be a positive integer');
  const out: Series = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i++) {
    let max = -Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      const v = values[j]!;
      if (v > max) max = v;
    }
    out[i] = Number.isFinite(max) ? max : null;
  }
  return out;
}

export function lowest(values: readonly number[], period: number): Series {
  if (!Number.isInteger(period) || period <= 0) throw new Error('period must be a positive integer');
  const out: Series = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i++) {
    let min = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      const v = values[j]!;
      if (v < min) min = v;
    }
    out[i] = Number.isFinite(min) ? min : null;
  }
  return out;
}

export function stdev(values: readonly number[], period: number): Series {
  if (!Number.isInteger(period) || period <= 0) throw new Error('period must be a positive integer');
  const out: Series = new Array(values.length).fill(null);
  const means = sma(values, period);
  for (let i = period - 1; i < values.length; i++) {
    const mean = means[i];
    if (mean === null || mean === undefined) continue;
    let sumSq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = values[j]! - mean;
      sumSq += d * d;
    }
    out[i] = Math.sqrt(sumSq / period);
  }
  return out;
}

export function crossOver(
  a: readonly (number | null)[],
  b: readonly (number | null)[],
): boolean[] {
  const len = Math.min(a.length, b.length);
  const out = new Array<boolean>(len).fill(false);
  for (let i = 1; i < len; i++) {
    const prevA = a[i - 1];
    const prevB = b[i - 1];
    const currA = a[i];
    const currB = b[i];
    if (
      typeof prevA === 'number' &&
      typeof prevB === 'number' &&
      typeof currA === 'number' &&
      typeof currB === 'number'
    ) {
      out[i] = prevA <= prevB && currA > currB;
    }
  }
  return out;
}

export function crossUnder(
  a: readonly (number | null)[],
  b: readonly (number | null)[],
): boolean[] {
  const len = Math.min(a.length, b.length);
  const out = new Array<boolean>(len).fill(false);
  for (let i = 1; i < len; i++) {
    const prevA = a[i - 1];
    const prevB = b[i - 1];
    const currA = a[i];
    const currB = b[i];
    if (
      typeof prevA === 'number' &&
      typeof prevB === 'number' &&
      typeof currA === 'number' &&
      typeof currB === 'number'
    ) {
      out[i] = prevA >= prevB && currA < currB;
    }
  }
  return out;
}

export const SANDBOX_HELPERS: SandboxHelpers = Object.freeze({
  sma,
  ema,
  rsi,
  atr,
  highest,
  lowest,
  stdev,
  crossOver,
  crossUnder,
});
