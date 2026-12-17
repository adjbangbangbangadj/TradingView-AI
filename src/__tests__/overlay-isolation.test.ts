import { describe, expect, it, vi } from 'vitest';
import type { KLineData, Overlay } from 'klinecharts';
import { AI_GROUP_ID, BACKTEST_GROUP_ID, USER_GROUP_ID } from '../lib/chart/constants';
import { createChartController, type ChartLike } from '../lib/chart/controller';

function createOverlayMockChart() {
  const overlays: Overlay[] = [];
  let seq = 0;
  const scrollToTimestamp = vi.fn();
  const data: KLineData[] = [
    { timestamp: 1_700_000_000_000, open: 100, high: 105, low: 95, close: 102, volume: 100 },
    { timestamp: 1_700_003_600_000, open: 102, high: 108, low: 100, close: 106, volume: 120 },
  ];

  const chart: ChartLike = {
    createOverlay: (val) => {
      const list = Array.isArray(val) ? val : [val];
      const ids = list.map((item) => {
        const obj = typeof item === 'string' ? { name: item } : item;
        const id = obj.id ?? `ov_${++seq}`;
        overlays.push({
          id,
          name: obj.name,
          groupId: obj.groupId ?? 'default',
          points: obj.points ?? [],
          extendData: obj.extendData,
        } as Overlay);
        return id;
      });
      return Array.isArray(val) ? ids : (ids[0] ?? null);
    },
    overrideOverlay: () => true,
    removeOverlay: (filter) => {
      const before = overlays.length;
      for (let i = overlays.length - 1; i >= 0; i--) {
        const o = overlays[i]!;
        const matchId = !filter?.id || o.id === filter.id;
        const matchGroup = !filter?.groupId || o.groupId === filter.groupId;
        const matchName = !filter?.name || o.name === filter.name;
        if (matchId && matchGroup && matchName) overlays.splice(i, 1);
      }
      return overlays.length !== before;
    },
    getOverlays: (filter) =>
      overlays.filter((o) => {
        const matchId = !filter?.id || o.id === filter.id;
        const matchGroup = !filter?.groupId || o.groupId === filter.groupId;
        const matchName = !filter?.name || o.name === filter.name;
        return matchId && matchGroup && matchName;
      }),
    createIndicator: () => 'ind_1',
    overrideIndicator: () => true,
    removeIndicator: () => true,
    getIndicators: () => [],
    getDataList: () => data,
    getVisibleRange: () => ({ from: 0, to: 2, realFrom: 0, realTo: 2 }),
    scrollToTimestamp,
  };

  return { chart, overlays, scrollToTimestamp };
}

describe('Three-group overlay isolation (user_overlay / ai_overlay / backtest_overlay)', () => {
  it('clears each overlay group independently without affecting the other two groups', () => {
    const { chart, scrollToTimestamp } = createOverlayMockChart();
    const ctl = createChartController(chart, { setTimeframe: () => undefined });

    // Seed all 3 overlay groups
    ctl.restoreUserDrawings([
      {
        id: 'u1',
        name: 'horizontalStraightLine',
        points: [{ timestamp: 1_700_000_000_000, value: 99 }],
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    const aiRes = ctl.drawHorizontalLine({ price: 108, label: '阻力 R1' });
    expect(aiRes.ok).toBe(true);
    const btRes = ctl.renderBacktestSignals([
      { timestamp: 1_700_000_000_000, price: 95, side: 'BUY', label: 'BUY' },
      { timestamp: 1_700_003_600_000, price: 108, side: 'SELL', label: 'SELL +4.0%' },
    ]);
    expect(btRes.ok).toBe(true);

    expect(chart.getOverlays({ groupId: USER_GROUP_ID })).toHaveLength(1);
    expect(chart.getOverlays({ groupId: AI_GROUP_ID })).toHaveLength(1);
    expect(chart.getOverlays({ groupId: BACKTEST_GROUP_ID })).toHaveLength(2);

    // 1. Clear backtest_overlay ONLY
    ctl.clearBacktestSignals();
    expect(chart.getOverlays({ groupId: BACKTEST_GROUP_ID })).toHaveLength(0);
    expect(chart.getOverlays({ groupId: USER_GROUP_ID })).toHaveLength(1);
    expect(chart.getOverlays({ groupId: AI_GROUP_ID })).toHaveLength(1);

    // Re-add backtest signals, then clear ai_overlay ONLY
    ctl.renderBacktestSignals([
      { timestamp: 1_700_000_000_000, price: 95, side: 'BUY', label: 'BUY' },
    ]);
    ctl.clearAiDrawings();
    expect(chart.getOverlays({ groupId: AI_GROUP_ID })).toHaveLength(0);
    expect(chart.getOverlays({ groupId: USER_GROUP_ID })).toHaveLength(1);
    expect(chart.getOverlays({ groupId: BACKTEST_GROUP_ID })).toHaveLength(1);

    // Re-add ai_overlay, then clear user_overlay ONLY
    ctl.drawHorizontalLine({ price: 104, label: '支撑 S1' });
    ctl.clearUserDrawings();
    expect(chart.getOverlays({ groupId: USER_GROUP_ID })).toHaveLength(0);
    expect(chart.getOverlays({ groupId: AI_GROUP_ID })).toHaveLength(1);
    expect(chart.getOverlays({ groupId: BACKTEST_GROUP_ID })).toHaveLength(1);

    // Verify scrollToTimestamp passthrough
    ctl.scrollToTimestamp(1_700_003_600_000, 300);
    expect(scrollToTimestamp).toHaveBeenCalledWith(1_700_003_600_000, 300);
  });
});
