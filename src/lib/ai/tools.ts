import { tool } from 'ai';
import { z } from 'zod';
import { INDICATOR_NAMES } from '../chart/controller';
import { TIMEFRAMES } from '../types';

const color = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'color must be #RRGGBB')
  .optional()
  .describe('Hex color like #22c55e (support) or #ef4444 (resistance)');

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

export const addIndicatorSchema = z.object({
  name: z.enum(INDICATOR_NAMES),
  params: z.array(z.number().int().positive().max(500)).max(4).optional(),
  pane: z.enum(['main', 'sub']).optional(),
});

export const switchTimeframeSchema = z.object({ timeframe: z.enum(TIMEFRAMES) });

export const clearAiDrawingsSchema = z.object({});

export const TOOL_SCHEMAS = {
  drawHorizontalLine: drawHorizontalLineSchema,
  drawPriceRange: drawPriceRangeSchema,
  addIndicator: addIndicatorSchema,
  switchTimeframe: switchTimeframeSchema,
  clearAiDrawings: clearAiDrawingsSchema,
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
    description: 'Draw a labeled horizontal price line (support, resistance, entry, stop-loss, take-profit) on the chart.',
    inputSchema: drawHorizontalLineSchema,
  }),
  drawPriceRange: tool({
    description: 'Highlight a horizontal price zone (supply/demand or risk-reward zone) between two prices.',
    inputSchema: drawPriceRangeSchema,
  }),
  addIndicator: tool({
    description: 'Add or update a technical indicator on the chart (main pane: EMA/MA/BOLL, sub pane: RSI/MACD/VOL).',
    inputSchema: addIndicatorSchema,
  }),
  switchTimeframe: tool({
    description: 'Switch the chart interval for multi-timeframe inspection. The next turn will contain the new context.',
    inputSchema: switchTimeframeSchema,
  }),
  clearAiDrawings: tool({
    description: 'Remove all previously AI-drawn overlays. User drawings are preserved.',
    inputSchema: clearAiDrawingsSchema,
  }),
};
