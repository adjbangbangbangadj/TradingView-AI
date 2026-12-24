import { describe, expect, it, vi } from 'vitest';
import { createChartController, type ChartLike } from './controller';
import {
  AI_GROUP_ID,
  PATH_DRAWING_OVERLAY,
  POSITION_PLAN_OVERLAY,
  PRO_FIB_CHANNEL_OVERLAY,
  PRO_FIB_EXTENSION_OVERLAY,
  PRO_FIB_RETRACEMENT_OVERLAY,
  USER_GROUP_ID,
} from './constants';
import type { KLineData } from 'klinecharts';

interface FakeOverlay {
  id: string;
  name: string;
  groupId: string;
  currentStep?: number;
  points: { timestamp?: number; value?: number }[];
  extendData: unknown;
}
interface FakeIndicator {
  id: string;
  name: string;
  paneId: string;
  calcParams?: number[];
}

function makeChart(closes = [100, 101, 102, 103]) {
  const data: KLineData[] = closes.map((c, i) => ({ timestamp: i * 1000, open: c, high: c + 1, low: c - 1, close: c, volume: 5 }));
  let overlays: FakeOverlay[] = [
    { id: 'user1', name: 'horizontalStraightLine', groupId: 'user', points: [{ value: 99 }], extendData: undefined },
  ];
  let indicators: FakeIndicator[] = [];
  let seq = 0;
  const matches = (f: Record<string, unknown> | undefined, o: Record<string, unknown>) =>
    !f || Object.entries(f).every(([k, v]) => v === undefined || o[k] === v);
  const chart = {
    getDataList: () => data,
    getVisibleRange: () => ({ from: 0, to: data.length, realFrom: 0, realTo: data.length }),
    createOverlay: vi.fn((v: unknown) => {
      const o = v as Omit<FakeOverlay, 'id'> & { id?: string };
      const id = o.id ?? `ov${++seq}`;
      const hasPoints = Array.isArray(o.points) && o.points.length > 0;
      overlays.push({ ...o, id, groupId: o.groupId ?? '', currentStep: hasPoints ? -1 : 1, points: o.points ?? [] });
      return id;
    }),
    overrideOverlay: vi.fn((patch: Record<string, unknown>) => {
      overlays = overlays.map((o) =>
        matches({ id: patch.id, groupId: patch.groupId }, o as unknown as Record<string, unknown>)
          ? { ...o, ...patch }
          : o,
      );
      return true;
    }),
    removeOverlay: vi.fn((f?: Record<string, unknown>) => {
      overlays = overlays.filter((o) => !matches(f, o as unknown as Record<string, unknown>));
      return true;
    }),
    getOverlays: (f?: Record<string, unknown>) => overlays.filter((o) => matches(f, o as unknown as Record<string, unknown>)),
    createIndicator: vi.fn((v: unknown) => {
      const i = v as FakeIndicator;
      const id = `ind${++seq}`;
      indicators.push({ ...i, id, paneId: i.paneId ?? `indicator_pane_${seq}` });
      return id;
    }),
    overrideIndicator: vi.fn(() => true),
    removeIndicator: vi.fn((f?: Record<string, unknown>) => {
      indicators = indicators.filter((i) => !matches(f, i as unknown as Record<string, unknown>));
      return true;
    }),
    getIndicators: (f?: Record<string, unknown>) => indicators.filter((i) => matches(f, i as unknown as Record<string, unknown>)),
  };
  return { chart: chart as unknown as ChartLike, raw: chart };
}

describe('ChartController', () => {
  it('draws AI lines tagged with ai_overlay group and returns a receipt', () => {
    const { chart, raw } = makeChart();
    const ctl = createChartController(chart, { setTimeframe: vi.fn() });
    const r = ctl.drawHorizontalLine({ price: 101.5, label: 'R1' });
    expect(r).toMatchObject({ ok: true, overlayId: 'ov1' });
    const arg = raw.createOverlay.mock.calls[0]![0] as Record<string, unknown>;
    expect(arg.groupId).toBe(AI_GROUP_ID);
    expect(arg.points).toEqual([{ timestamp: 3000, value: 101.5 }]);
  });

  it('rejects hallucinated prices via the guard without touching the chart', () => {
    const { chart, raw } = makeChart();
    const ctl = createChartController(chart, { setTimeframe: vi.fn() });
    const r = ctl.drawHorizontalLine({ price: 1_000_000, label: 'bogus' });
    expect(r.ok).toBe(false);
    expect(raw.createOverlay).not.toHaveBeenCalled();
    expect(ctl.drawPriceRange({ startPrice: 100, endPrice: 999, label: 'x' }).ok).toBe(false);
  });

  it('draws price ranges ordered high->low', () => {
    const { chart, raw } = makeChart();
    const ctl = createChartController(chart, { setTimeframe: vi.fn() });
    expect(ctl.drawPriceRange({ startPrice: 99, endPrice: 102, label: 'Demand' }).ok).toBe(true);
    const arg = raw.createOverlay.mock.calls[0]![0] as { points: { value: number }[] };
    expect(arg.points.map((p) => p.value)).toEqual([102, 99]);
  });

  it('clearAiDrawings preserves user overlays', () => {
    const { chart } = makeChart();
    const ctl = createChartController(chart, { setTimeframe: vi.fn() });
    ctl.drawHorizontalLine({ price: 101, label: 'S1' });
    ctl.drawPriceRange({ startPrice: 100, endPrice: 102, label: 'Z' });
    expect(ctl.listOverlays()).toHaveLength(3);
    expect(ctl.clearAiDrawings()).toMatchObject({ ok: true, message: 'Removed 2 AI overlay(s)' });
    const left = ctl.listOverlays();
    expect(left).toEqual([{ id: 'user1', kind: 'hline', source: 'user', label: undefined, price: 99 }]);
  });

  it('adds indicators to the right pane and updates existing ones', () => {
    const { chart, raw } = makeChart();
    const ctl = createChartController(chart, { setTimeframe: vi.fn() });
    expect(ctl.addIndicator({ name: 'EMA', params: [20, 50] }).ok).toBe(true);
    expect(raw.createIndicator).toHaveBeenLastCalledWith({ name: 'EMA', calcParams: [20, 50], paneId: 'candle_pane' }, true);
    expect(ctl.addIndicator({ name: 'RSI' }).ok).toBe(true);
    expect(raw.createIndicator).toHaveBeenLastCalledWith({ name: 'RSI' }, false);
    expect(ctl.addIndicator({ name: 'EMA', params: [9] })).toMatchObject({ ok: true });
    expect(raw.overrideIndicator).toHaveBeenCalledWith({ name: 'EMA', paneId: 'candle_pane', calcParams: [9] });
    expect(raw.createIndicator).toHaveBeenCalledTimes(2);
    expect(ctl.hasIndicator('RSI')).toBe(true);
  });

  it('switchTimeframe delegates to the store and rejects 4h on cn_a_share', async () => {
    const setTimeframe = vi.fn();
    const { chart } = makeChart();
    const ctl = createChartController(chart, {
      setTimeframe,
      getContextMeta: () => ({ market: 'crypto', symbol: 'BTCUSDT', timeframe: '15m' }),
    });
    await expect(ctl.switchTimeframe({ timeframe: '4h' })).resolves.toMatchObject({ ok: true });
    expect(setTimeframe).toHaveBeenCalledWith('4h');

    const cnCtl = createChartController(chart, {
      setTimeframe: vi.fn(),
      getContextMeta: () => ({ market: 'cn_a_share', symbol: '600519', timeframe: '1d' }),
    });
    const rej = await cnCtl.switchTimeframe({ timeframe: '4h' });
    expect(rej.ok).toBe(false);
    expect(!rej.ok && rej.reason).toContain('4h');
  });

  it('blocks drawing EMA/MA dynamic indicators as static horizontal lines', () => {
    const { chart, raw } = makeChart();
    const ctl = createChartController(chart, { setTimeframe: vi.fn() });
    const res = ctl.drawHorizontalLine({ price: 101, label: '支撑 S1（EMA20）' });
    expect(res.ok).toBe(false);
    expect(!res.ok && res.reason).toContain('addIndicator');
    expect(raw.createOverlay).not.toHaveBeenCalled();
  });

  it('draws AI Fib & Position Plan into ai_overlay (unlocked), normalizes seconds->ms, and rejects invalid plans', () => {
    const { chart, raw } = makeChart([100, 102, 104, 105]);
    const ctl = createChartController(chart, { setTimeframe: vi.fn() });

    // Seconds timestamp auto-normalized to ms
    const fibRes = ctl.drawFibRetracement({
      startTimestamp: 1_700_000_000,
      startPrice: 95,
      endTimestamp: 1_700_003_600,
      endPrice: 110,
      preset: 'price_action',
      logMode: true,
    });
    expect(fibRes.ok).toBe(true);
    const fibArg = raw.createOverlay.mock.calls.at(-1)![0] as Record<string, unknown>;
    expect(fibArg.name).toBe(PRO_FIB_RETRACEMENT_OVERLAY);
    expect(fibArg.groupId).toBe(AI_GROUP_ID);
    expect(fibArg.lock).toBe(false);
    expect((fibArg.points as { timestamp: number }[])[0]!.timestamp).toBe(1_700_000_000_000);

    const extRes = ctl.drawFibExtension({
      pointA: { timestamp: 1000, price: 90 },
      pointB: { timestamp: 2000, price: 110 },
      pointC: { timestamp: 3000, price: 100 },
    });
    expect(extRes.ok).toBe(true);
    expect((raw.createOverlay.mock.calls.at(-1)![0] as Record<string, unknown>).name).toBe(
      PRO_FIB_EXTENSION_OVERLAY,
    );

    // Inverted long plan MUST be rejected without calling createOverlay
    const callsBefore = raw.createOverlay.mock.calls.length;
    const badPos = ctl.drawPositionPlan({
      side: 'long',
      entryTimestamp: 2000,
      entryPrice: 105,
      stopLoss: 110,
      takeProfit: 120,
    });
    expect(badPos.ok).toBe(false);
    expect(raw.createOverlay.mock.calls.length).toBe(callsBefore);

    const goodPos = ctl.drawPositionPlan({
      side: 'long',
      entryTimestamp: 2000,
      entryPrice: 105,
      stopLoss: 100,
      takeProfit: 115,
    });
    expect(goodPos.ok).toBe(true);
    const posId = (goodPos as { ok: true; overlayId: string }).overlayId;
    const posArg = raw.createOverlay.mock.calls.at(-1)![0] as Record<string, unknown>;
    expect(posArg.name).toBe(POSITION_PLAN_OVERLAY);
    expect(posArg.groupId).toBe(AI_GROUP_ID);

    // Updating extendData MUST pass a brand-new object reference for klinecharts v10.1.1 shouldUpdate()
    const prevExt = raw.getOverlays({ id: posId })[0]!.extendData;
    expect(ctl.updateOverlayConfig(posId, { side: 'short', riskPct: 2 })).toBe(true);
    const nextOverlay = raw.getOverlays({ id: posId })[0]!;
    expect(nextOverlay.extendData).not.toBe(prevExt);
    expect((nextOverlay.points[1]!.value ?? 0) < (nextOverlay.points[0]!.value ?? 0)).toBe(true);
    expect((nextOverlay.points[2]!.value ?? 0) > (nextOverlay.points[0]!.value ?? 0)).toBe(true);

    // Promoting AI overlay moves it cleanly from ai_overlay -> user_overlay
    const promoted = ctl.promoteAiOverlayToUser(posId);
    expect(promoted.ok).toBe(true);
    expect(raw.getOverlays({ id: posId })).toHaveLength(0);
    expect(raw.getOverlays({ groupId: USER_GROUP_ID })).toHaveLength(1);
  });

  it('draws AI Fib channel via drawFibChannel and preserves hidden drawings when restoring by timeframe', () => {
    const { chart, raw } = makeChart([100, 102, 104, 105]);
    const ctl = createChartController(chart, { setTimeframe: vi.fn() });

    const chRes = ctl.drawFibChannel({
      pointA: { timestamp: 1000, price: 98 },
      pointB: { timestamp: 3000, price: 104 },
      pointC: { timestamp: 2000, price: 106 },
      preset: 'equal',
      logMode: true,
    });
    expect(chRes.ok).toBe(true);
    const chArg = raw.createOverlay.mock.calls.at(-1)![0] as Record<string, unknown>;
    expect(chArg.name).toBe(PRO_FIB_CHANNEL_OVERLAY);
    expect(chArg.groupId).toBe(AI_GROUP_ID);
    expect(chArg.lock).toBe(false);

    // Reject vertical channel (same A/B timestamp)
    const badCh = ctl.drawFibChannel({
      pointA: { timestamp: 2000, price: 98 },
      pointB: { timestamp: 2000, price: 104 },
      pointC: { timestamp: 3000, price: 106 },
    });
    expect(badCh.ok).toBe(false);

    // Restore filtered by active timeframe
    const count15m = ctl.restoreUserDrawings(
      [
        {
          id: 'u_1h_only',
          name: 'horizontalStraightLine',
          points: [{ timestamp: 1000, value: 99 }],
          config: { visibility: { mode: 'custom', timeframes: ['1h'] } },
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'u_all',
          name: 'horizontalStraightLine',
          points: [{ timestamp: 2000, value: 101 }],
          config: { visibility: { mode: 'all' } },
          createdAt: 2,
          updatedAt: 2,
        },
      ],
      '15m',
    );
    expect(count15m).toBe(1);
    expect(raw.getOverlays({ groupId: USER_GROUP_ID }).map((o) => o.id)).toEqual(['u_all']);
  });

  it('finishPendingDrawing preserves all 3 committed pathDrawing vertices, trims hover tail, and re-creates finished overlay', () => {
    const { chart, raw } = makeChart([100, 102, 104, 106]);
    const onUserDrawingUpsert = vi.fn();
    const onDrawingFinished = vi.fn();
    const ctl = createChartController(chart, {
      setTimeframe: vi.fn(),
      onUserDrawingUpsert,
      onDrawingFinished,
    });

    // Case 1: 3 clicks, NO mousemove before Enter -> currentStep = 4, points.length = 3 (keep all 3!)
    const id1 = ctl.startUserDrawing('path');
    expect(id1).toBeTruthy();
    const ov1 = raw.getOverlays({ id: id1! })[0]!;
    ov1.points = [
      { timestamp: 0, value: 100 },
      { timestamp: 1000, value: 104 },
      { timestamp: 2000, value: 102 },
    ];
    ov1.currentStep = 4;

    raw.removeOverlay.mockClear();
    raw.createOverlay.mockClear();
    expect(ctl.finishPendingDrawing()).toBe(true);
    // Must remove first (clears _progressOverlayInfo in klinecharts) then re-create completed
    expect(raw.removeOverlay).toHaveBeenCalledWith({ id: id1 });
    expect(raw.createOverlay).toHaveBeenCalledTimes(1);
    expect(raw.removeOverlay.mock.invocationCallOrder[0]!).toBeLessThan(
      raw.createOverlay.mock.invocationCallOrder[0]!,
    );
    const created1 = raw.getOverlays({ id: id1! })[0]!;
    expect(created1.name).toBe(PATH_DRAWING_OVERLAY);
    expect(created1.currentStep).toBe(-1);
    expect(created1.points).toHaveLength(3);
    expect(onUserDrawingUpsert).toHaveBeenCalledTimes(1);
    expect(onDrawingFinished).toHaveBeenCalledTimes(1);

    // Case 2: 3 clicks + mousemove hover preview -> currentStep = 4, points.length = 4 (trim 4th hover point!)
    const id2 = ctl.startUserDrawing('path');
    const ov2 = raw.getOverlays({ id: id2! })[0]!;
    ov2.points = [
      { timestamp: 0, value: 100 },
      { timestamp: 1000, value: 104 },
      { timestamp: 2000, value: 102 },
      { timestamp: 3000, value: 108 }, // uncommitted hover preview
    ];
    ov2.currentStep = 4;
    expect(ctl.finishPendingDrawing()).toBe(true);
    expect(raw.getOverlays({ id: id2! })[0]!.points).toEqual([
      { timestamp: 0, value: 100 },
      { timestamp: 1000, value: 104 },
      { timestamp: 2000, value: 102 },
    ]);

    // Case 3: fewer than 2 valid points -> remove cleanly without persisting
    onUserDrawingUpsert.mockClear();
    const id3 = ctl.startUserDrawing('path');
    const ov3 = raw.getOverlays({ id: id3! })[0]!;
    ov3.points = [
      { timestamp: 0, value: 100 },
      { timestamp: 1000, value: 103 }, // hover preview only
    ];
    ov3.currentStep = 2;
    expect(ctl.finishPendingDrawing()).toBe(false);
    expect(raw.getOverlays({ id: id3! })).toHaveLength(0);
    expect(onUserDrawingUpsert).not.toHaveBeenCalled();
  });

  it('supports cloning, locked delete guard, exact coordinate validation, and hidden-aware applySnapshot', () => {
    const { chart, raw } = makeChart([100, 102, 104, 106]);
    const ctl = createChartController(chart, { setTimeframe: vi.fn() });

    // Restore a user positionPlan and a hidden line + 1h-only line
    ctl.applySnapshot(
      [
        {
          id: 'pos_u1',
          name: POSITION_PLAN_OVERLAY,
          points: [
            { timestamp: 1000, value: 100 },
            { timestamp: 4000, value: 115 },
            { timestamp: 4000, value: 95 },
          ],
          config: { side: 'long', locked: true, visibility: { mode: 'all' } },
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'hidden_eye',
          name: 'horizontalStraightLine',
          points: [{ timestamp: 1000, value: 103 }],
          config: { hidden: true, visibility: { mode: 'all' } },
          createdAt: 2,
          updatedAt: 2,
        },
        {
          id: 'tf_1h',
          name: 'horizontalStraightLine',
          points: [{ timestamp: 1000, value: 104 }],
          config: { visibility: { mode: 'custom', timeframes: ['1h'] } },
          createdAt: 3,
          updatedAt: 3,
        },
      ],
      '15m',
    );
    expect(raw.getOverlays({ groupId: USER_GROUP_ID }).map((o) => o.id)).toEqual(['pos_u1', 'hidden_eye']);
    // hidden_eye must be mounted with visible: false
    expect((raw.getOverlays({ id: 'hidden_eye' })[0] as unknown as { visible?: boolean }).visible).toBe(false);

    // Locked drawing MUST resist deleteSelectedUserOverlay() without force
    expect(ctl.selectOverlayById('pos_u1')).toBe(true);
    expect(ctl.deleteSelectedUserOverlay().ok).toBe(false);
    expect(raw.getOverlays({ id: 'pos_u1' })).toHaveLength(1);

    // Inverted long coordinates MUST be rejected
    const badCoords = ctl.updateOverlayPoints('pos_u1', [
      { timestamp: 1000, value: 100 },
      { timestamp: 4000, value: 90 }, // TP < Entry (invalid for long)
      { timestamp: 4000, value: 95 },
    ]);
    expect(badCoords.ok).toBe(false);

    // Valid coordinates succeed
    const goodCoords = ctl.updateOverlayPoints('pos_u1', [
      { timestamp: 1000, value: 101 },
      { timestamp: 4000, value: 120 },
      { timestamp: 4000, value: 94 },
    ]);
    expect(goodCoords.ok).toBe(true);

    // Clone creates an unlocked offset copy
    const clonedRes = ctl.cloneOverlay('pos_u1', { offsetPrice: 2, offsetTimeMs: 1000 });
    expect(clonedRes.ok).toBe(true);
    const cloneId = (clonedRes as { ok: true; overlayId: string }).overlayId;
    expect(cloneId).not.toBe('pos_u1');
    expect(raw.getOverlays({ id: cloneId })[0]!.points[0]!.value).toBeCloseTo(103, 6);

    // Unlocking allows delete
    expect(ctl.setOverlayLocked('pos_u1', false)).toBe(true);
    expect(ctl.deleteUserOverlayById('pos_u1').ok).toBe(true);
    expect(raw.getOverlays({ id: 'pos_u1' })).toHaveLength(0);
  });
});
