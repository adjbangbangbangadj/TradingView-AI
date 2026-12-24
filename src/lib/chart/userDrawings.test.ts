import { describe, expect, it, vi } from 'vitest';
import { buildChartContext, serializeContext } from '../ai/contextSerializer';
import {
  AI_GROUP_ID,
  POSITION_PLAN_OVERLAY,
  PRO_FIB_EXTENSION_OVERLAY,
  PRO_FIB_RETRACEMENT_OVERLAY,
  USER_GROUP_ID,
  USER_RECT_OVERLAY,
} from './constants';
import { createChartController, type ChartLike } from './controller';
import {
  clonePersistedDrawing,
  computeFibLevels,
  describeUserDrawing,
  loadFavoritesCollapsed,
  loadFavoriteTools,
  loadMagnetMode,
  loadRiskDefaults,
  loadStayInDrawingMode,
  loadUserDrawings,
  normalizePersistedDrawing,
  projectTrendlinePrice,
  removeUserDrawingsByIds,
  saveFavoritesCollapsed,
  saveFavoriteTools,
  saveMagnetMode,
  saveRiskDefaults,
  saveStayInDrawingMode,
  saveUserDrawings,
  type PersistedUserDrawing,
} from './userDrawings';
import type { Candle } from '../types';
import type { KLineData } from 'klinecharts';

describe('projectTrendlinePrice & user drawings math', () => {
  it('deterministically projects rising and falling trendlines to latest candle timestamp', () => {
    // Rising trendline: (t=1000, p=100) -> (t=2000, p=110) => at t=3000, p=120
    const rising = projectTrendlinePrice(
      { timestamp: 1000, value: 100 },
      { timestamp: 2000, value: 110 },
      3000,
      126,
    );
    expect(rising).not.toBeNull();
    expect(rising!.projectedPrice).toBeCloseTo(120, 6);
    expect(rising!.slopeDirection).toBe('上升趋势线');
    expect(rising!.diffPct).toBeCloseTo(5, 2);

    // Falling trendline with reversed anchor order: (t=2000, p=90) & (t=1000, p=100) => at t=3000, p=80
    const falling = projectTrendlinePrice(
      { timestamp: 2000, value: 90 },
      { timestamp: 1000, value: 100 },
      3000,
      76,
    );
    expect(falling).not.toBeNull();
    expect(falling!.projectedPrice).toBeCloseTo(80, 6);
    expect(falling!.slopeDirection).toBe('下降趋势线');
    expect(falling!.diffPct).toBeCloseTo(-5, 2);
  });

  it('returns null when anchor timestamps are identical', () => {
    expect(
      projectTrendlinePrice({ timestamp: 1000, value: 100 }, { timestamp: 1000, value: 110 }, 2000),
    ).toBeNull();
  });

  it('computes Fibonacci 0.382 / 0.5 / 0.618 retracement levels and serializes userDrawings separately from aiDrawings', () => {
    const fib = computeFibLevels({ timestamp: 1000, value: 100 }, { timestamp: 2000, value: 200 });
    expect(fib.map((f) => Number(f.price.toFixed(1)))).toEqual([161.8, 150, 138.2]);

    const candles: Candle[] = Array.from({ length: 30 }, (_, i) => ({
      timestamp: (i + 1) * 3_600_000,
      open: 100 + i,
      high: 102 + i,
      low: 99 + i,
      close: 100 + i,
      volume: 10,
    }));
    const trend: PersistedUserDrawing = {
      id: 'u1',
      name: 'rayLine',
      points: [
        { timestamp: 10 * 3_600_000, value: 100 },
        { timestamp: 20 * 3_600_000, value: 110 },
      ],
      createdAt: 1,
      updatedAt: 1,
    };
    const rect: PersistedUserDrawing = {
      id: 'u2',
      name: USER_RECT_OVERLAY,
      points: [
        { timestamp: 15 * 3_600_000, value: 110 },
        { timestamp: 25 * 3_600_000, value: 121 },
      ],
      createdAt: 2,
      updatedAt: 2,
    };

    const desc = describeUserDrawing(trend, candles.at(-1));
    expect(desc.projection?.projectedPrice).toBeCloseTo(120, 6);

    const ctx = buildChartContext({
      market: 'crypto',
      symbol: 'BTCUSDT',
      timeframe: '1h',
      candles,
      overlays: [{ id: 'ai1', kind: 'hline', source: 'ai', price: 135, label: 'R1' }],
      userDrawings: [trend, rect],
      priceChange24hPct: 1.5,
    });
    const text = serializeContext(ctx);
    expect(text).toContain('### User Hand-Drawn Overlays (user_overlay)');
    expect(text).toContain('最新K线投影价=120');
    expect(text).toContain('幅度 10%');
    expect(text).toContain('### AI Overlays (ai_overlay): [ai] hline 135 "R1"');
  });

  it('persists and isolates user drawings per market:symbol (SSR-safe fallback in Node)', () => {
    const d1: PersistedUserDrawing = {
      id: 'btc1',
      name: 'horizontalStraightLine',
      points: [{ timestamp: 1000, value: 45000 }],
      createdAt: 1,
      updatedAt: 1,
    };
    saveUserDrawings('crypto', 'BTCUSDT', [d1]);
    saveUserDrawings('cn_a_share', '600519', []);
    expect(loadUserDrawings('crypto', 'BTCUSDT')).toMatchObject([
      {
        ...d1,
        config: { color: '#38bdf8', lineStyle: 'solid', locked: false },
      },
    ]);
    expect(loadUserDrawings('cn_a_share', '600519')).toEqual([]);
    saveUserDrawings('crypto', 'BTCUSDT', []);
    expect(loadUserDrawings('crypto', 'BTCUSDT')).toEqual([]);
  });

  it('migrates legacy drawings without config seamlessly and preserves custom config on reload', () => {
    const legacyRaw: PersistedUserDrawing = {
      id: 'legacy_fib_1',
      name: 'fibonacciLine',
      points: [
        { timestamp: 1000, value: 100 },
        { timestamp: 2000, value: 200 },
      ],
      createdAt: 10,
      updatedAt: 10,
    };
    const migrated = normalizePersistedDrawing(legacyRaw);
    expect(migrated.config).toBeDefined();
    expect(migrated.config?.locked).toBe(false);

    const proFib: PersistedUserDrawing = {
      id: 'pf1',
      name: PRO_FIB_RETRACEMENT_OVERLAY,
      points: [
        { timestamp: 1000, value: 100 },
        { timestamp: 2000, value: 400 },
      ],
      config: {
        preset: 'price_action',
        ratios: [-0.5, 0, 0.5, 0.618, 0.705, 1],
        logMode: true,
        reverse: true,
        extendRight: false,
        fillOpacity: 0.12,
        color: '#a78bfa',
        lineStyle: 'dashed',
        locked: true,
      },
      createdAt: 20,
      updatedAt: 20,
    };
    const pos: PersistedUserDrawing = {
      id: 'pp1',
      name: POSITION_PLAN_OVERLAY,
      points: [
        { timestamp: 1000, value: 100 },
        { timestamp: 5000, value: 120 },
        { timestamp: 5000, value: 90 },
      ],
      config: { side: 'long', accountSize: 50_000, riskPct: 2 },
      createdAt: 30,
      updatedAt: 30,
    };
    const ext: PersistedUserDrawing = {
      id: 'ext1',
      name: PRO_FIB_EXTENSION_OVERLAY,
      points: [
        { timestamp: 1000, value: 100 },
        { timestamp: 2000, value: 200 },
        { timestamp: 3000, value: 150 },
      ],
      createdAt: 40,
      updatedAt: 40,
    };

    saveUserDrawings('us_stock', 'NVDA', [legacyRaw, proFib, pos, ext]);
    const loaded = loadUserDrawings('us_stock', 'NVDA');
    expect(loaded).toHaveLength(4);
    expect(loaded[0]!.config).toBeDefined();
    expect(loaded[1]!.config?.logMode).toBe(true);
    expect(loaded[1]!.config?.preset).toBe('price_action');
    expect(loaded[2]!.config?.accountSize).toBe(50_000);
    expect(loaded[2]!.config?.riskPct).toBe(2);
    expect(loaded[3]!.config?.ratios).toContain(1.618);

    saveMagnetMode('strong');
    expect(loadMagnetMode()).toBe('strong');
    saveMagnetMode('off');
    expect(loadMagnetMode()).toBe('off');

    saveRiskDefaults({ accountSize: 25_000, riskPct: 0.5 });
    expect(loadRiskDefaults()).toEqual({ accountSize: 25_000, riskPct: 0.5 });
    saveRiskDefaults({ accountSize: 10_000, riskPct: 1 });
  });

  it('deep-clones drawings with disabled alert copy, batch-removes by id, and persists favorites & stay mode', () => {
    const src: PersistedUserDrawing = {
      id: 'orig_1',
      name: PRO_FIB_RETRACEMENT_OVERLAY,
      points: [
        { timestamp: 1000, value: 100 },
        { timestamp: 2000, value: 200 },
      ],
      config: {
        preset: 'golden_zone',
        ratios: [0, 0.5, 0.618, 1],
        locked: true,
        hidden: true,
        alert: { enabled: true, condition: 'cross_up', triggerMode: 'once', triggeredAt: 555 },
      },
      createdAt: 1,
      updatedAt: 1,
    };
    const cloned = clonePersistedDrawing(src, { offsetPrice: 5, offsetTimeMs: 500 });
    expect(cloned.id).not.toBe(src.id);
    expect(cloned.points[0]).toEqual({ timestamp: 1500, value: 105 });
    expect(cloned.config?.locked).toBe(false);
    expect(cloned.config?.hidden).toBe(false);
    expect(cloned.config?.alert?.enabled).toBe(false);
    expect(cloned.config?.alert?.triggeredAt).toBeUndefined();
    // Mutating clone MUST NOT affect original
    cloned.config!.ratios!.push(1.618);
    expect(src.config?.ratios).not.toContain(1.618);

    saveUserDrawings('crypto', 'SOLUSDT', [src, cloned]);
    removeUserDrawingsByIds('crypto', 'SOLUSDT', [cloned.id]);
    expect(loadUserDrawings('crypto', 'SOLUSDT').map((d) => d.id)).toEqual(['orig_1']);
    saveUserDrawings('crypto', 'SOLUSDT', []);

    saveFavoriteTools(['hray', 'fib', 'avwap', 'hray']);
    expect(loadFavoriteTools()).toEqual(['hray', 'fib', 'avwap']);
    saveFavoriteTools([]);

    saveStayInDrawingMode(true);
    expect(loadStayInDrawingMode()).toBe(true);
    saveStayInDrawingMode(false);

    saveFavoritesCollapsed(true);
    expect(loadFavoritesCollapsed()).toBe(true);
    saveFavoritesCollapsed(false);
  });
});

describe('ChartController user_overlay vs ai_overlay isolation', () => {
  it('never collides between clearUserDrawings and clearAiDrawings', () => {
    const data: KLineData[] = [
      { timestamp: 1000, open: 100, high: 105, low: 95, close: 102, volume: 10 },
      { timestamp: 2000, open: 102, high: 106, low: 98, close: 104, volume: 12 },
    ];
    let overlays: Array<Record<string, unknown>> = [];
    let seq = 0;
    const matches = (f: Record<string, unknown> | undefined, o: Record<string, unknown>) =>
      !f || Object.entries(f).every(([k, v]) => v === undefined || o[k] === v);

    const chart = {
      getDataList: () => data,
      getVisibleRange: () => ({ from: 0, to: 2, realFrom: 0, realTo: 2 }),
      createOverlay: vi.fn((v: Record<string, unknown>) => {
        const id = (v.id as string) ?? `ov${++seq}`;
        overlays.push({ ...v, id, points: v.points ?? [] });
        return id;
      }),
      overrideOverlay: vi.fn(() => true),
      removeOverlay: vi.fn((f?: Record<string, unknown>) => {
        overlays = overlays.filter((o) => !matches(f, o));
        return true;
      }),
      getOverlays: (f?: Record<string, unknown>) => overlays.filter((o) => matches(f, o)),
      createIndicator: vi.fn(() => 'ind1'),
      overrideIndicator: vi.fn(() => true),
      removeIndicator: vi.fn(() => true),
      getIndicators: () => [],
    } as unknown as ChartLike;

    const ctl = createChartController(chart, { setTimeframe: vi.fn() });

    // Restore 1 user horizontal line and draw 1 AI horizontal line
    ctl.restoreUserDrawings([
      {
        id: 'user_line_1',
        name: 'horizontalStraightLine',
        points: [{ timestamp: 2000, value: 100 }],
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    expect(ctl.drawHorizontalLine({ price: 105, label: '阻力 R1' }).ok).toBe(true);
    expect(overlays.filter((o) => o.groupId === USER_GROUP_ID)).toHaveLength(1);
    expect(overlays.filter((o) => o.groupId === AI_GROUP_ID)).toHaveLength(1);

    // Clearing AI drawings must keep user_overlay untouched!
    ctl.clearAiDrawings();
    expect(overlays.filter((o) => o.groupId === AI_GROUP_ID)).toHaveLength(0);
    expect(overlays.filter((o) => o.groupId === USER_GROUP_ID)).toHaveLength(1);

    // Re-add AI line, then clearUserDrawings must keep ai_overlay untouched!
    expect(ctl.drawHorizontalLine({ price: 105, label: '阻力 R1' }).ok).toBe(true);
    ctl.clearUserDrawings();
    expect(overlays.filter((o) => o.groupId === USER_GROUP_ID)).toHaveLength(0);
    expect(overlays.filter((o) => o.groupId === AI_GROUP_ID)).toHaveLength(1);
  });
});
