import type { Candle, MarketType, Timeframe } from '../types';

export type IndicatorFigureType = 'line' | 'bar' | 'circle';

export interface IndicatorFigureDef {
  key: string;
  title: string;
  type: IndicatorFigureType;
  color?: string;
  baseValue?: number;
}

export interface CustomIndicatorDef {
  id: string;
  name: string;
  shortName: string;
  pane: 'main' | 'sub';
  figures: IndicatorFigureDef[];
  code: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

/** Timestamp (ms) -> figureKey -> numeric value or null. */
export type CustomIndicatorSeriesMap = Record<number, Record<string, number | null>>;

export type BacktestSignal = 'BUY' | 'SELL' | 'HOLD';

export interface BacktestConfig {
  name: string;
  code: string;
  initialCapital: number;
  feeBps: number;
  slippageBps: number;
  barLimit: number;
}

export interface TradeRecord {
  index: number;
  entryTimestamp: number;
  entryPrice: number;
  exitTimestamp: number;
  exitPrice: number;
  quantity: number;
  entryFee: number;
  exitFee: number;
  pnl: number;
  returnPct: number;
  barsHeld: number;
}

export interface OpenPositionSummary {
  entryTimestamp: number;
  entryPrice: number;
  markTimestamp: number;
  markPrice: number;
  quantity: number;
  unrealizedPnl: number;
  unrealizedReturnPct: number;
}

export interface EquityPoint {
  timestamp: number;
  equity: number;
  buyAndHoldEquity: number;
  strategyReturnPct: number;
  buyAndHoldReturnPct: number;
}

export interface BacktestMetrics {
  initialCapital: number;
  finalEquity: number;
  totalReturnPct: number;
  buyAndHoldPct: number;
  excessReturnPct: number;
  winRatePct: number;
  profitFactor: number | null;
  avgWinLossRatio: number | null;
  maxDrawdownPct: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
}

export interface BacktestResult {
  id: string;
  name: string;
  code: string;
  market: MarketType;
  symbol: string;
  timeframe: Timeframe;
  barsTested: number;
  excludedLiveBar: boolean;
  dateRange: { start: string; end: string };
  config: {
    initialCapital: number;
    feeBps: number;
    slippageBps: number;
  };
  metrics: BacktestMetrics;
  trades: TradeRecord[];
  openPosition: OpenPositionSummary | null;
  equityCurve: EquityPoint[];
  createdAt: number;
}

export type SandboxRunIndicatorResponse =
  | {
      ok: true;
      seriesByTs: CustomIndicatorSeriesMap;
      validBars: number;
      latest: Record<string, number | null>;
      durationMs: number;
    }
  | {
      ok: false;
      error: string;
      timedOut?: boolean;
      durationMs: number;
    };

export type SandboxRunStrategyResponse =
  | {
      ok: true;
      signals: BacktestSignal[];
      durationMs: number;
    }
  | {
      ok: false;
      error: string;
      timedOut?: boolean;
      durationMs: number;
    };

export interface SandboxHelpers {
  sma(values: readonly number[], period: number): (number | null)[];
  ema(values: readonly number[], period: number): (number | null)[];
  rsi(closes: readonly number[], period?: number): (number | null)[];
  atr(candles: readonly Candle[], period?: number): (number | null)[];
  highest(values: readonly number[], period: number): (number | null)[];
  lowest(values: readonly number[], period: number): (number | null)[];
  stdev(values: readonly number[], period: number): (number | null)[];
  crossOver(a: readonly (number | null)[], b: readonly (number | null)[]): boolean[];
  crossUnder(a: readonly (number | null)[], b: readonly (number | null)[]): boolean[];
}
