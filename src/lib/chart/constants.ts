import type { MarketType, Timeframe } from '../types';

export const AI_GROUP_ID = 'ai_overlay';
export const AI_LINE_OVERLAY = 'aiPriceLine';
export const AI_RANGE_OVERLAY = 'aiPriceRange';

export interface AiOverlayExtend {
  label: string;
  color: string;
  style?: 'solid' | 'dashed';
  market?: MarketType;
  symbol?: string;
  timeframe?: Timeframe;
}
