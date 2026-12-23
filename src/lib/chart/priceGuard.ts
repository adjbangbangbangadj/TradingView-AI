import type { PositionSide } from './fibonacciMath';

export type ToolReceipt =
  | { ok: true; overlayId?: string; message?: string; data?: Record<string, unknown> }
  | { ok: false; reason: string };

export interface PriceReference {
  lastClose: number;
  visibleLow: number;
  visibleHigh: number;
}

const DYNAMIC_INDICATOR_LABEL_RE =
  /(?:^|[\s（(【\[\/\-_:,，])(EMA|MA|SMA|BOLL|VWAP)\d*(?:$|[\s）)】\]\/\-_:,，\u4e00-\u9fff])|均线|布林/i;

/**
 * Prevent plotting dynamic indicators (EMA/MA/SMA/BOLL/VWAP) as static horizontal lines.
 * Returns null when label is acceptable; otherwise an instructive error receipt guiding addIndicator.
 */
export function guardDynamicIndicatorLabel(label: string): ToolReceipt | null {
  if (DYNAMIC_INDICATOR_LABEL_RE.test(label.trim())) {
    return {
      ok: false,
      reason:
        `Rejected "${label}": EMA/MA/SMA/BOLL/VWAP are dynamic indicators and must NOT be drawn as static horizontal lines. ` +
        'Call addIndicator (e.g. { name: "EMA", params: [20, 50], pane: "main" }) instead, and reserve drawHorizontalLine for 2–3 key static support/resistance levels.',
    };
  }
  return null;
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

/**
 * Anti-hallucination + logical ordering guard for `drawPositionPlan`.
 * Long requires:  stopLoss < entryPrice < takeProfit
 * Short requires: takeProfit < entryPrice < stopLoss
 */
export function guardPositionPlan(
  plan: { side: PositionSide; entryPrice: number; stopLoss: number; takeProfit: number },
  ref: PriceReference,
  maxDeviation = 0.5,
): ToolReceipt | null {
  const priceErr =
    guardPrice(plan.entryPrice, ref, maxDeviation) ??
    guardPrice(plan.stopLoss, ref, maxDeviation) ??
    guardPrice(plan.takeProfit, ref, maxDeviation);
  if (priceErr) return priceErr;

  if (plan.side === 'long') {
    if (!(plan.stopLoss < plan.entryPrice && plan.entryPrice < plan.takeProfit)) {
      return {
        ok: false,
        reason:
          `Invalid LONG position plan ordering: must satisfy stopLoss < entryPrice < takeProfit ` +
          `(got stopLoss=${plan.stopLoss}, entryPrice=${plan.entryPrice}, takeProfit=${plan.takeProfit}). ` +
          'Fix the price levels and retry.',
      };
    }
  } else {
    if (!(plan.takeProfit < plan.entryPrice && plan.entryPrice < plan.stopLoss)) {
      return {
        ok: false,
        reason:
          `Invalid SHORT position plan ordering: must satisfy takeProfit < entryPrice < stopLoss ` +
          `(got takeProfit=${plan.takeProfit}, entryPrice=${plan.entryPrice}, stopLoss=${plan.stopLoss}). ` +
          'Fix the price levels and retry.',
      };
    }
  }

  return null;
}
