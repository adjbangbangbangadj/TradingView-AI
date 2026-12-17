import type { MarketType, Timeframe } from '../types';

export const AI_GROUP_ID = 'ai_overlay';
export const USER_GROUP_ID = 'user_overlay';
export const BACKTEST_GROUP_ID = 'backtest_overlay';

export const AI_LINE_OVERLAY = 'aiPriceLine';
export const AI_RANGE_OVERLAY = 'aiPriceRange';
export const USER_RECT_OVERLAY = 'userRect';
export const BACKTEST_SIGNAL_OVERLAY = 'backtestSignal';

export type DrawingToolId = 'pointer' | 'hline' | 'segment' | 'ray' | 'rect' | 'fib';

export type UserOverlayKind =
  | 'horizontalStraightLine'
  | 'segment'
  | 'rayLine'
  | typeof USER_RECT_OVERLAY
  | 'fibonacciLine';

export const TOOL_TO_OVERLAY: Record<Exclude<DrawingToolId, 'pointer'>, UserOverlayKind> = {
  hline: 'horizontalStraightLine',
  segment: 'segment',
  ray: 'rayLine',
  rect: USER_RECT_OVERLAY,
  fib: 'fibonacciLine',
};

export const USER_OVERLAY_NAMES: ReadonlySet<string> = new Set<string>(Object.values(TOOL_TO_OVERLAY));

export interface AiOverlayExtend {
  label: string;
  color: string;
  style?: 'solid' | 'dashed';
  market?: MarketType;
  symbol?: string;
  timeframe?: Timeframe;
}

export interface BacktestSignalExtend {
  side: 'BUY' | 'SELL';
  label: string;
  price?: number;
}
