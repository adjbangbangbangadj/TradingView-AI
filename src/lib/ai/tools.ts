import { tool } from 'ai';
import { z } from 'zod';
import { INDICATOR_NAMES } from '../chart/controller';
import { TIMEFRAMES } from '../types';

const color = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'color must be #RRGGBB')
  .optional()
  .describe('Hex color like #22c55e (support) or #ef4444 (resistance)');

const anchorPointSchema = z.object({
  timestamp: z.number().positive().describe('Unix timestamp in milliseconds (or seconds from context CSV; auto-normalized to ms)'),
  price: z.number().positive().describe('Exact anchor price from the chart context'),
});

export const drawHorizontalLineSchema = z.object({
  price: z.number().positive().describe('Exact price level taken from the chart context'),
  label: z.string().min(1).max(40).describe('Short label, e.g. "支撑 S1", "阻力 R1", "SL", "TP1"'),
  color,
  style: z.enum(['solid', 'dashed']).optional(),
});

export const drawPriceRangeSchema = z.object({
  startPrice: z.number().positive(),
  endPrice: z.number().positive(),
  label: z.string().min(1).max(40),
  color,
});

export const drawFibRetracementSchema = z.object({
  startTimestamp: z.number().positive().describe('Anchor P1 (ratio=1) unix timestamp (ms or seconds)'),
  startPrice: z.number().positive().describe('Anchor P1 (ratio=1) exact swing price'),
  endTimestamp: z.number().positive().describe('Anchor P2 (ratio=0) unix timestamp (ms or seconds)'),
  endPrice: z.number().positive().describe('Anchor P2 (ratio=0) exact swing price'),
  preset: z.enum(['classic', 'price_action', 'golden_zone']).optional(),
  logMode: z.boolean().optional(),
  reverse: z.boolean().optional(),
  extendRight: z.boolean().optional(),
  label: z.string().min(1).max(40).optional(),
});

export const drawFibExtensionSchema = z.object({
  pointA: anchorPointSchema.describe('Impulse start anchor A'),
  pointB: anchorPointSchema.describe('Impulse end anchor B'),
  pointC: anchorPointSchema.describe('Pullback anchor C'),
  logMode: z.boolean().optional(),
  extendRight: z.boolean().optional(),
  label: z.string().min(1).max(40).optional(),
});

export const drawFibChannelSchema = z.object({
  pointA: anchorPointSchema.describe('Channel baseline start anchor A'),
  pointB: anchorPointSchema.describe('Channel baseline end anchor B (timestamp must differ from A)'),
  pointC: anchorPointSchema.describe('Parallel channel offset anchor C'),
  preset: z.enum(['standard', 'equal']).optional(),
  logMode: z.boolean().optional(),
  extendLeft: z.boolean().optional(),
  extendRight: z.boolean().optional(),
  label: z.string().min(1).max(40).optional(),
});

export const drawPositionPlanSchema = z.object({
  side: z.enum(['long', 'short']).describe('Trade direction: long (SL < entry < TP) or short (TP < entry < SL)'),
  entryTimestamp: z.number().positive().describe('Entry anchor unix timestamp (ms or seconds)'),
  entryPrice: z.number().positive().describe('Exact planned entry price'),
  stopLoss: z.number().positive().describe('Exact stop-loss price (must obey side ordering)'),
  takeProfit: z.number().positive().describe('Exact take-profit price (must obey side ordering)'),
  endTimestamp: z.number().positive().optional().describe('Optional right edge timestamp of the box'),
  label: z.string().min(1).max(40).optional(),
});

export const addIndicatorSchema = z.object({
  name: z.enum(INDICATOR_NAMES),
  params: z.array(z.number().int().positive().max(500)).max(4).optional(),
  pane: z.enum(['main', 'sub']).optional(),
});

export const switchTimeframeSchema = z.object({ timeframe: z.enum(TIMEFRAMES) });

export const clearAiDrawingsSchema = z.object({});

export const indicatorFigureSchema = z.object({
  key: z
    .string()
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,23}$/, 'figure key must be a valid JS identifier')
    .describe('Property key returned per bar in code, e.g. "diff" or "upper"'),
  title: z.string().min(1).max(20).describe('Short legend title, e.g. "DIFF"'),
  type: z.enum(['line', 'bar', 'circle']).default('line'),
  color,
  baseValue: z.number().optional().describe('Baseline for bar figures, typically 0'),
});

export const createCustomIndicatorSchema = z.object({
  id: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{2,32}$/, 'id must be 2-32 alphanumeric/dash/underscore characters')
    .describe('Unique slug id, e.g. "ema_spread"'),
  name: z.string().min(1).max(40).describe('Display name, e.g. "EMA 差值动能"'),
  shortName: z.string().min(1).max(16).describe('Short chart legend label, e.g. "EMADIFF"'),
  pane: z.enum(['main', 'sub']).default('sub'),
  figures: z.array(indicatorFigureSchema).min(1).max(5),
  code: z
    .string()
    .min(10)
    .max(8000)
    .describe(
      'Pure JS function body receiving (candles, helpers). helpers provides sma, ema, rsi, atr, highest, lowest, stdev, crossOver, crossUnder. ' +
        'Must return an array of length candles.length where each element is an object mapping every figure key to number | null.',
    ),
});

export const runBacktestSchema = z.object({
  name: z.string().min(1).max(60).describe('Strategy name, e.g. "EMA 12/26 金叉死叉"'),
  code: z
    .string()
    .min(10)
    .max(8000)
    .describe(
      'Pure JS function body receiving (candles, helpers). helpers provides sma, ema, rsi, atr, highest, lowest, stdev, crossOver, crossUnder. ' +
        'Must return an array of length candles.length containing "BUY", "SELL", or "HOLD" for each bar (causal on bar close, no lookahead).',
    ),
  initialCapital: z.number().positive().max(1e9).default(10_000),
  feeBps: z.number().min(0).max(200).default(10).describe('Per-side commission in basis points (10 = 0.1%)'),
  slippageBps: z.number().min(0).max(200).default(5).describe('Per-side slippage in basis points (5 = 0.05%)'),
  barLimit: z.number().int().min(50).max(500).default(500).describe('Number of historical bars to test (max 500)'),
});

export const TOOL_SCHEMAS = {
  drawHorizontalLine: drawHorizontalLineSchema,
  drawPriceRange: drawPriceRangeSchema,
  drawFibRetracement: drawFibRetracementSchema,
  drawFibExtension: drawFibExtensionSchema,
  drawFibChannel: drawFibChannelSchema,
  drawPositionPlan: drawPositionPlanSchema,
  addIndicator: addIndicatorSchema,
  switchTimeframe: switchTimeframeSchema,
  clearAiDrawings: clearAiDrawingsSchema,
  createCustomIndicator: createCustomIndicatorSchema,
  runBacktest: runBacktestSchema,
} as const;

export type ChartToolName = keyof typeof TOOL_SCHEMAS;

export function isChartToolName(n: string): n is ChartToolName {
  return Object.prototype.hasOwnProperty.call(TOOL_SCHEMAS, n);
}

/**
 * Tool definitions sent to the model. No `execute` => the tool call is forwarded to
 * the browser, executed against the live ChartController, and the receipt is sent back.
 */
export const chartTools = {
  drawHorizontalLine: tool({
    description:
      'Draw a labeled static horizontal price line (key support, resistance, entry, stop-loss, take-profit). ' +
      'NEVER use this for dynamic moving averages/bands (EMA, MA, SMA, BOLL, VWAP) — use addIndicator instead. Limit to 2–3 most critical levels per turn.',
    inputSchema: drawHorizontalLineSchema,
  }),
  drawPriceRange: tool({
    description: 'Highlight a horizontal price zone (supply/demand or risk-reward zone) between two prices.',
    inputSchema: drawPriceRangeSchema,
  }),
  drawFibRetracement: tool({
    description:
      'Draw a professional 2-point Fibonacci retracement (proFibRetracement) between two swing anchors from the chart context. ' +
      'Supports preset templates (classic, price_action, golden_zone), logMode, reverse, and extendRight. Mounted on ai_overlay and draggable by the user.',
    inputSchema: drawFibRetracementSchema,
  }),
  drawFibExtension: tool({
    description:
      'Draw a 3-point trend-based Fibonacci extension (proFibExtension) using anchors pointA -> pointB -> pointC from the chart context.',
    inputSchema: drawFibExtensionSchema,
  }),
  drawFibChannel: tool({
    description:
      'Draw a 3-point Fibonacci parallel channel (proFibChannel) where pointA -> pointB define baseline slope and pointC defines channel width. ' +
      'Mounted on ai_overlay (unlocked & draggable).',
    inputSchema: drawFibChannelSchema,
  }),
  drawPositionPlan: tool({
    description:
      'Draw a long or short risk-reward Position Plan box (positionPlan) with entry, stopLoss, and takeProfit. ' +
      'Ordering is strictly validated: long requires stopLoss < entryPrice < takeProfit; short requires takeProfit < entryPrice < stopLoss.',
    inputSchema: drawPositionPlanSchema,
  }),
  addIndicator: tool({
    description: 'Add or update a technical indicator on the chart (main pane: EMA/MA/BOLL, sub pane: RSI/MACD/VOL).',
    inputSchema: addIndicatorSchema,
  }),
  switchTimeframe: tool({
    description:
      'Switch the chart interval for multi-timeframe inspection (note: CN A-shares support 15m, 1h, 1d only — not 4h). The next turn will contain the new context.',
    inputSchema: switchTimeframeSchema,
  }),
  clearAiDrawings: tool({
    description: 'Remove all previously AI-drawn overlays. User drawings are preserved.',
    inputSchema: clearAiDrawingsSchema,
  }),
  createCustomIndicator: tool({
    description:
      'Create and mount a custom technical indicator computed safely inside a Web Worker sandbox. ' +
      'Write a pure JS function body using (candles, helpers) — helpers exposes sma, ema, rsi, atr, highest, lowest, stdev, crossOver, crossUnder — ' +
      'and return an array of length candles.length where each item maps every figure key to number | null.',
    inputSchema: createCustomIndicatorSchema,
  }),
  runBacktest: tool({
    description:
      'Run a deterministic local strategy backtest inside a Web Worker sandbox on up to 500 closed historical bars (excluding the unclosed live bar), ' +
      'plot BUY/SELL markers on the chart, open the equity curve report panel, and return exact KPI metrics (totalReturnPct, buyAndHoldPct, winRatePct, profitFactor, avgWinLossRatio, maxDrawdownPct, trades).',
    inputSchema: runBacktestSchema,
  }),
};
