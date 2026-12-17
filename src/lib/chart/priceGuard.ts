export type ToolReceipt =
  | { ok: true; overlayId?: string; message?: string }
  | { ok: false; reason: string };

export interface PriceReference {
  lastClose: number;
  visibleLow: number;
  visibleHigh: number;
}

/**
 * Anti-hallucination guard. Returns `null` when the price is acceptable,
 * otherwise a failed receipt explaining why.
 */
export function guardPrice(price: number, ref: PriceReference, maxDeviation = 0.5): ToolReceipt | null {
  if (!Number.isFinite(price) || price <= 0) {
    return { ok: false, reason: `Invalid price ${String(price)}: must be a positive finite number.` };
  }
  if (!Number.isFinite(ref.lastClose) || ref.lastClose <= 0) {
    return { ok: false, reason: 'No market data loaded yet; cannot validate price.' };
  }
  const deviation = Math.abs(price - ref.lastClose) / ref.lastClose;
  if (deviation > maxDeviation) {
    return {
      ok: false,
      reason:
        `Price ${price} deviates ${(deviation * 100).toFixed(1)}% from current close ${ref.lastClose} ` +
        `(limit ${(maxDeviation * 100).toFixed(0)}%). Visible range is ${ref.visibleLow}–${ref.visibleHigh}. ` +
        'Use only prices present in the chart context.',
    };
  }
  return null;
}
