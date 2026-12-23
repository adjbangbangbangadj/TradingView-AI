import { registerOverlay } from 'klinecharts';
import { aiPriceLine, aiPriceRange } from './aiOverlays';
import {
  horizontalRay,
  pathDrawing,
  proZoneBox,
  textCallout,
} from './annotationOverlays';
import {
  proFibChannel,
  proFibExtension,
  proFibRetracement,
  proFibTimeZone,
} from './fibOverlays';
import { harmonicABCD, harmonicXABCD } from './harmonicOverlays';
import { backtestSignal, measureBox, positionPlan, userRect } from './tradeOverlays';
import { anchoredVwap, proFRVP } from './volumeOverlays';

export { withAlpha, labelStyles } from './shared';
export { aiPriceLine, aiPriceRange } from './aiOverlays';
export {
  proFibChannel,
  proFibExtension,
  proFibRetracement,
  proFibTimeZone,
} from './fibOverlays';
export { harmonicABCD, harmonicXABCD } from './harmonicOverlays';
export { anchoredVwap, proFRVP } from './volumeOverlays';
export {
  horizontalRay,
  pathDrawing,
  proZoneBox,
  textCallout,
} from './annotationOverlays';
export { backtestSignal, measureBox, positionPlan, userRect } from './tradeOverlays';

let registered = false;

/** Idempotent registration for all 18 custom AI, drawing, Fibonacci, Harmonic, Volume, Annotation, and Backtest overlays. */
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
  registerOverlay(proFRVP);
  registerOverlay(anchoredVwap);
  registerOverlay(proZoneBox);
  registerOverlay(horizontalRay);
  registerOverlay(pathDrawing);
  registerOverlay(textCallout);
  registerOverlay(positionPlan);
  registerOverlay(measureBox);
  registered = true;
}
