import { registerOverlay } from 'klinecharts';
import { aiPriceLine, aiPriceRange } from './aiOverlays';
import {
  proFibChannel,
  proFibExtension,
  proFibRetracement,
  proFibTimeZone,
} from './fibOverlays';
import { harmonicABCD, harmonicXABCD } from './harmonicOverlays';
import { backtestSignal, measureBox, positionPlan, userRect } from './tradeOverlays';

export { withAlpha, labelStyles } from './shared';
export { aiPriceLine, aiPriceRange } from './aiOverlays';
export {
  proFibChannel,
  proFibExtension,
  proFibRetracement,
  proFibTimeZone,
} from './fibOverlays';
export { harmonicABCD, harmonicXABCD } from './harmonicOverlays';
export { backtestSignal, measureBox, positionPlan, userRect } from './tradeOverlays';

let registered = false;

/** Idempotent registration for all 12 custom AI, drawing, Fibonacci, Harmonic, position plan, and backtest overlays. */
export function registerAiOverlays(): void {
  if (registered) return;
  registerOverlay(aiPriceLine);
  registerOverlay(aiPriceRange);
  registerOverlay(userRect);
  registerOverlay(backtestSignal);
  registerOverlay(proFibRetracement);
  registerOverlay(proFibExtension);
  registerOverlay(proFibChannel);
  registerOverlay(proFibTimeZone);
  registerOverlay(harmonicABCD);
  registerOverlay(harmonicXABCD);
  registerOverlay(positionPlan);
  registerOverlay(measureBox);
  registered = true;
}
