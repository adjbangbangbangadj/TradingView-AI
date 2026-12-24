import { describe, expect, it, vi } from 'vitest';
import type { UIMessage } from 'ai';
import {
  addIndicatorSchema,
  clearAiDrawingsSchema,
  createCustomIndicatorSchema,
  drawFibExtensionSchema,
  drawFibRetracementSchema,
  drawHorizontalLineSchema,
  drawPositionPlanSchema,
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

  it('validates drawFibRetracement, drawFibExtension, and drawPositionPlan schemas', () => {
    expect(
      drawFibRetracementSchema.safeParse({
        startTimestamp: 1700000000,
        startPrice: 90000,
        endTimestamp: 1700003600,
        endPrice: 95000,
        preset: 'price_action',
        logMode: true,
      }).success,
    ).toBe(true);
    expect(
      drawFibRetracementSchema.safeParse({
        startTimestamp: 1700000000,
        startPrice: -10,
        endTimestamp: 1700003600,
        endPrice: 95000,
      }).success,
    ).toBe(false);

    expect(
      drawFibExtensionSchema.safeParse({
        pointA: { timestamp: 1000, price: 100 },
        pointB: { timestamp: 2000, price: 120 },
        pointC: { timestamp: 3000, price: 110 },
      }).success,
    ).toBe(true);

    expect(
      drawPositionPlanSchema.safeParse({
        side: 'long',
        entryTimestamp: 1700000000,
        entryPrice: 95000,
        stopLoss: 93000,
        takeProfit: 100000,
      }).success,
    ).toBe(true);
    expect(
      drawPositionPlanSchema.safeParse({
        side: 'invalid',
        entryTimestamp: 1700000000,
        entryPrice: 95000,
        stopLoss: 93000,
        takeProfit: 100000,
      }).success,
    ).toBe(false);
  });
});

describe('toolRuntime', () => {
  const mockController = (): ChartController => ({
    drawHorizontalLine: vi.fn(() => ({ ok: true as const, overlayId: 'hl1' })),
    drawPriceRange: vi.fn(() => ({ ok: true as const, overlayId: 'rg1' })),
    drawFibRetracement: vi.fn(() => ({ ok: true as const, overlayId: 'fib1' })),
    drawFibExtension: vi.fn(() => ({ ok: true as const, overlayId: 'ext1' })),
    drawFibChannel: vi.fn(() => ({ ok: true as const, overlayId: 'ch1' })),
    drawPositionPlan: vi.fn(() => ({ ok: true as const, overlayId: 'pos1' })),
    addIndicator: vi.fn(() => ({ ok: true as const, overlayId: 'ind1' })),
    removeIndicator: vi.fn(() => ({ ok: true as const })),
    hasIndicator: vi.fn(() => false),
    switchTimeframe: vi.fn(async () => ({ ok: true as const })),
    clearAiDrawings: vi.fn(() => ({ ok: true as const })),
    removeAiOverlayById: vi.fn(() => ({ ok: true as const })),
    listOverlays: vi.fn(() => []),
    getCandles: vi.fn(() => []),
    startUserDrawing: vi.fn(() => null),
    cancelPendingDrawing: vi.fn(),
    finishPendingDrawing: vi.fn(() => false),
    clearSelection: vi.fn(),
    setMagnetMode: vi.fn(),
    getSelectedOverlay: vi.fn(() => null),
    selectOverlayById: vi.fn(() => true),
    updateOverlayConfig: vi.fn(() => true),
    updateOverlayPoints: vi.fn(() => ({ ok: true as const, overlayId: 'u1' })),
    cloneOverlay: vi.fn(() => ({ ok: true as const, overlayId: 'c1' })),
    setOverlayHidden: vi.fn(() => true),
    setOverlayLocked: vi.fn(() => true),
    setOverlayName: vi.fn(() => true),
    promoteAiOverlayToUser: vi.fn(() => ({ ok: true as const, overlayId: 'u1' })),
    deleteSelectedUserOverlay: vi.fn(() => ({ ok: true as const })),
    deleteUserOverlayById: vi.fn(() => ({ ok: true as const })),
    deleteUserOverlaysByIds: vi.fn(() => ({ ok: true as const })),
    clearUserDrawings: vi.fn(() => ({ ok: true as const })),
    listUserDrawings: vi.fn(() => []),
    restoreUserDrawings: vi.fn(() => 0),
    applySnapshot: vi.fn(() => 0),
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
    expect(await executeChartTool(ctl, 'drawFibRetracement', { startTimestamp: 1000, startPrice: 90, endTimestamp: 2000, endPrice: 110 })).toMatchObject({ ok: true, overlayId: 'fib1' });
    expect(await executeChartTool(ctl, 'drawFibExtension', { pointA: { timestamp: 1000, price: 90 }, pointB: { timestamp: 2000, price: 110 }, pointC: { timestamp: 3000, price: 100 } })).toMatchObject({ ok: true, overlayId: 'ext1' });
    expect(await executeChartTool(ctl, 'drawFibChannel', { pointA: { timestamp: 1000, price: 90 }, pointB: { timestamp: 2000, price: 110 }, pointC: { timestamp: 3000, price: 105 } })).toMatchObject({ ok: true, overlayId: 'ch1' });
    expect(await executeChartTool(ctl, 'drawPositionPlan', { side: 'long', entryTimestamp: 1000, entryPrice: 100, stopLoss: 95, takeProfit: 110 })).toMatchObject({ ok: true, overlayId: 'pos1' });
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
