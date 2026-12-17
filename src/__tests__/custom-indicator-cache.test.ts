import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Indicator, KLineData, Overlay } from 'klinecharts';
import { createChartController, type ChartLike } from '../lib/chart/controller';
import {
  buildCustomIndicatorTemplate,
  clearAllCustomIndicatorSeries,
  getCustomIndicatorRevision,
  lookupCustomIndicatorSeries,
  setCustomIndicatorSeries,
  toChartIndicatorName,
} from '../lib/chart/customIndicatorCache';
import type { CustomIndicatorDef } from '../lib/sandbox/types';

function makeDef(overrides?: Partial<CustomIndicatorDef>): CustomIndicatorDef {
  return {
    id: 'ema_diff',
    name: 'EMA Diff',
    shortName: 'EMADIFF',
    pane: 'sub',
    figures: [
      { key: 'diff', title: 'DIFF', type: 'bar', baseValue: 0 },
      { key: 'sig', title: 'SIG', type: 'line', color: '#f59e0b' },
    ],
    code: 'return candles.map(() => ({ diff: 1, sig: 1 }));',
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function createMockChart(): ChartLike & { indicators: Indicator[]; overrideCalls: unknown[] } {
  const indicators: Indicator[] = [];
  const overrideCalls: unknown[] = [];
  const data: KLineData[] = [
    { timestamp: 1000, open: 100, high: 102, low: 99, close: 101, volume: 10 },
    { timestamp: 2000, open: 101, high: 104, low: 100, close: 103, volume: 12 },
  ];

  return {
    indicators,
    overrideCalls,
    createOverlay: () => 'ov-1',
    overrideOverlay: () => true,
    removeOverlay: () => true,
    getOverlays: () => [] as Overlay[],
    createIndicator: (val, isStack) => {
      const obj = typeof val === 'string' ? { name: val } : val;
      const ind = {
        id: `ind_${indicators.length + 1}`,
        name: obj.name,
        paneId: obj.paneId ?? (isStack ? 'candle_pane' : 'indicator_pane_1'),
        extendData: obj.extendData,
      } as Indicator;
      indicators.push(ind);
      return ind.id;
    },
    overrideIndicator: (ov) => {
      overrideCalls.push(ov);
      const found = indicators.find((i) => i.name === ov.name);
      if (!found) return false;
      found.extendData = ov.extendData;
      return true;
    },
    removeIndicator: (filter) => {
      const before = indicators.length;
      for (let i = indicators.length - 1; i >= 0; i--) {
        const cur = indicators[i]!;
        if ((!filter?.name || cur.name === filter.name) && (!filter?.id || cur.id === filter.id)) {
          indicators.splice(i, 1);
        }
      }
      return indicators.length !== before;
    },
    getIndicators: (filter) =>
      indicators.filter(
        (i) => (!filter?.name || i.name === filter.name) && (!filter?.id || i.id === filter.id),
      ),
    getDataList: () => data,
    getVisibleRange: () => ({ from: 0, to: 2, realFrom: 0, realTo: 2 }),
  };
}

describe('Custom indicator Worker-to-Cache & live tick refresh', () => {
  beforeEach(() => {
    clearAllCustomIndicatorSeries();
  });

  it('performs O(1) timestamp lookup without executing user code and filters non-finite values', () => {
    setCustomIndicatorSeries('ema_diff', {
      1000: { diff: 1.5, sig: null },
      2000: { diff: -0.25, sig: Number.NaN },
    });
    const out = lookupCustomIndicatorSeries('ema_diff', [
      { timestamp: 1000 },
      { timestamp: 2000 },
      { timestamp: 3000 },
    ]);
    expect(out).toEqual([{ diff: 1.5 }, { diff: -0.25 }, {}]);
  });

  it('configures series=price on main pane and triggers shouldUpdate on extendData.rev changes', () => {
    const mainTpl = buildCustomIndicatorTemplate(makeDef({ pane: 'main' }));
    const subTpl = buildCustomIndicatorTemplate(makeDef({ pane: 'sub' }));
    expect(mainTpl.series).toBe('price');
    expect(subTpl.series).toBe('normal');

    const prev = { extendData: { rev: 1 }, figures: [], shortName: 'A', visible: true } as unknown as Indicator<
      Record<string, number | undefined>,
      unknown,
      { rev?: number }
    >;
    const currSame = { ...prev, extendData: { rev: 1 } };
    const currNext = { ...prev, extendData: { rev: 2 } };
    expect(subTpl.shouldUpdate!(prev, currSame)).toBe(false);
    expect(subTpl.shouldUpdate!(prev, currNext)).toEqual({ calc: true, draw: true });
  });

  it('mounts custom indicator and refreshes in-place via overrideIndicator on live ticks without recreating pane', () => {
    const chart = createMockChart();
    const regSpy = vi.fn((def: CustomIndicatorDef) => toChartIndicatorName(def.id));
    const ctl = createChartController(chart, {
      setTimeframe: () => undefined,
      registerCustomIndicator: regSpy,
    });

    const def = makeDef();
    const m = ctl.mountCustomIndicator(def, {
      1000: { diff: 1, sig: 0.5 },
      2000: { diff: 2, sig: 1.2 },
    });
    expect(m.ok).toBe(true);
    expect(regSpy).toHaveBeenCalledTimes(1);
    expect(chart.indicators).toHaveLength(1);
    expect(getCustomIndicatorRevision(def.id)).toBe(1);

    // Live SSE tick arrives -> refreshCustomIndicator updates cache & calls overrideIndicator in-place
    const ok = ctl.refreshCustomIndicator(def, {
      1000: { diff: 1, sig: 0.5 },
      2000: { diff: 2.75, sig: 1.6 },
    });
    expect(ok).toBe(true);
    expect(getCustomIndicatorRevision(def.id)).toBe(2);
    expect(chart.indicators).toHaveLength(1);
    expect(chart.overrideCalls).toHaveLength(1);
    expect((chart.overrideCalls[0] as { extendData: { rev: number } }).extendData.rev).toBe(2);

    // Verify calc lookup reflects the updated live tick value
    const latestLookup = lookupCustomIndicatorSeries(def.id, [{ timestamp: 2000 }]);
    expect(latestLookup[0]).toEqual({ diff: 2.75, sig: 1.6 });

    // Unmount cleans indicator and cache
    const u = ctl.unmountCustomIndicator(def.id);
    expect(u.ok).toBe(true);
    expect(chart.indicators).toHaveLength(0);
    expect(getCustomIndicatorRevision(def.id)).toBe(0);
  });
});
