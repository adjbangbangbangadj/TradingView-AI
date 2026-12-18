import { describe, expect, it, vi } from 'vitest';
import type { UIMessage } from 'ai';
import {
  addIndicatorSchema,
  clearAiDrawingsSchema,
  createCustomIndicatorSchema,
  drawHorizontalLineSchema,
  drawPriceRangeSchema,
  runBacktestSchema,
  switchTimeframeSchema,
} from './tools';
import { countAssistantSteps, executeChartTool, MAX_TOOL_STEPS, shouldAutoContinue } from './toolRuntime';
import { describeError, redactSecret } from './providerConfig';
import type { ChartController } from '../chart/controller';

describe('tool Zod schemas', () => {
  it('validates drawHorizontalLine', () => {
    expect(drawHorizontalLineSchema.safeParse({ price: 95000, label: '支撑 S1', color: '#22c55e', style: 'dashed' }).success).toBe(true);
    expect(drawHorizontalLineSchema.safeParse({ price: -10, label: 'bad' }).success).toBe(false);
    expect(drawHorizontalLineSchema.safeParse({ price: 100, label: 'bad', color: 'red' }).success).toBe(false);
  });

  it('validates drawPriceRange', () => {
    expect(drawPriceRangeSchema.safeParse({ startPrice: 90000, endPrice: 92000, label: 'Demand' }).success).toBe(true);
    expect(drawPriceRangeSchema.safeParse({ startPrice: 0, endPrice: 92000, label: 'Demand' }).success).toBe(false);
  });

  it('validates addIndicator / switchTimeframe / clearAiDrawings', () => {
    expect(addIndicatorSchema.safeParse({ name: 'EMA', params: [20, 50], pane: 'main' }).success).toBe(true);
    expect(addIndicatorSchema.safeParse({ name: 'UNKNOWN' }).success).toBe(false);
    expect(switchTimeframeSchema.safeParse({ timeframe: '4h' }).success).toBe(true);
    expect(switchTimeframeSchema.safeParse({ timeframe: '5m' }).success).toBe(true);
    expect(switchTimeframeSchema.safeParse({ timeframe: '7m' }).success).toBe(false);
    expect(clearAiDrawingsSchema.safeParse({}).success).toBe(true);
  });

  it('validates createCustomIndicator and runBacktest schemas', () => {
    expect(
      createCustomIndicatorSchema.safeParse({
        id: 'ema_diff',
        name: 'EMA Diff',
        shortName: 'EMADIFF',
        pane: 'sub',
        figures: [{ key: 'diff', title: 'DIFF', type: 'bar' }],
        code: 'return candles.map(() => ({ diff: 1 }));',
      }).success,
    ).toBe(true);
    expect(
      createCustomIndicatorSchema.safeParse({
        id: 'bad id!',
        name: 'Bad',
        shortName: 'BAD',
        figures: [],
        code: 'short',
      }).success,
    ).toBe(false);
    expect(
      runBacktestSchema.safeParse({
        name: 'EMA Cross',
        code: 'return candles.map(() => "HOLD");',
        initialCapital: 10000,
        feeBps: 10,
        slippageBps: 5,
        barLimit: 500,
      }).success,
    ).toBe(true);
    expect(
      runBacktestSchema.safeParse({
        name: 'Bad',
        code: 'x',
        barLimit: 9999,
      }).success,
    ).toBe(false);
  });
});

describe('toolRuntime', () => {
  const mockController = (): ChartController => ({
    drawHorizontalLine: vi.fn(() => ({ ok: true as const, overlayId: 'hl1' })),
    drawPriceRange: vi.fn(() => ({ ok: true as const, overlayId: 'rg1' })),
    addIndicator: vi.fn(() => ({ ok: true as const, overlayId: 'ind1' })),
    removeIndicator: vi.fn(() => ({ ok: true as const })),
    hasIndicator: vi.fn(() => false),
    switchTimeframe: vi.fn(async () => ({ ok: true as const })),
    clearAiDrawings: vi.fn(() => ({ ok: true as const })),
    listOverlays: vi.fn(() => []),
    getCandles: vi.fn(() => []),
    startUserDrawing: vi.fn(() => null),
    cancelPendingDrawing: vi.fn(),
    setMagnetMode: vi.fn(),
    deleteSelectedUserOverlay: vi.fn(() => ({ ok: true as const })),
    clearUserDrawings: vi.fn(() => ({ ok: true as const })),
    listUserDrawings: vi.fn(() => []),
    restoreUserDrawings: vi.fn(() => 0),
    mountCustomIndicator: vi.fn(() => ({ ok: true as const, overlayId: 'CUSTOM_test' })),
    refreshCustomIndicator: vi.fn(() => true),
    unmountCustomIndicator: vi.fn(() => ({ ok: true as const })),
    renderBacktestSignals: vi.fn(() => ({ ok: true as const })),
    clearBacktestSignals: vi.fn(() => ({ ok: true as const })),
    scrollToTimestamp: vi.fn(),
  });

  it('dispatches valid tool calls and rejects invalid inputs safely', async () => {
    const ctl = mockController();
    expect(await executeChartTool(ctl, 'drawHorizontalLine', { price: 100, label: 'S1' })).toMatchObject({ ok: true, overlayId: 'hl1' });
    expect(await executeChartTool(ctl, 'drawHorizontalLine', { price: -5, label: 'S1' })).toMatchObject({ ok: false });
    expect(await executeChartTool(ctl, 'notATool', {})).toMatchObject({ ok: false });
    expect(await executeChartTool(null, 'clearAiDrawings', {})).toMatchObject({ ok: false });
  });

  it('enforces MAX_TOOL_STEPS cap in shouldAutoContinue', () => {
    const mkMsg = (stepCount: number): UIMessage => ({
      id: 'm1',
      role: 'assistant',
      parts: Array.from({ length: stepCount }, () => ({ type: 'step-start' as const })),
    });
    const alwaysComplete = () => true;
    expect(countAssistantSteps([mkMsg(3)])).toBe(3);
    expect(shouldAutoContinue([mkMsg(MAX_TOOL_STEPS - 1)], alwaysComplete)).toBe(true);
    expect(shouldAutoContinue([mkMsg(MAX_TOOL_STEPS)], alwaysComplete)).toBe(false);
    expect(shouldAutoContinue([mkMsg(1)], () => false)).toBe(false);
  });
});

describe('providerConfig redaction', () => {
  it('redacts raw apiKey and Bearer tokens from error messages', () => {
    const secret = 'sk-super-secret-key-9999';
    expect(redactSecret(`Failed with ${secret} and Authorization: Bearer tok_abc123`, secret)).toBe(
      'Failed with *** and Authorization: Bearer ***',
    );
    expect(describeError(new Error(`Denied for ${secret}`), secret)).not.toContain(secret);
  });
});
