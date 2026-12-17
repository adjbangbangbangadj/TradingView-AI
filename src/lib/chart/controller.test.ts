import { describe, expect, it, vi } from 'vitest';
import { createChartController, type ChartLike } from './controller';
import { AI_GROUP_ID } from './constants';
import type { KLineData } from 'klinecharts';

interface FakeOverlay {
  id: string;
  name: string;
  groupId: string;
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
      const o = v as Omit<FakeOverlay, 'id'>;
      const id = `ov${++seq}`;
      overlays.push({ ...o, id, groupId: o.groupId ?? '' });
      return id;
    }),
    overrideOverlay: vi.fn(() => true),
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
});
