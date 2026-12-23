import { describe, expect, it } from 'vitest';
import {
  describeVisibility,
  findClosestVisibleTimeframe,
  isDrawingVisibleOnTimeframe,
} from './visibility';
import {
  loadUserDrawings,
  patchUserDrawingById,
  removeUserDrawingById,
  saveUserDrawings,
  upsertUserDrawing,
  type PersistedUserDrawing,
} from './userDrawings';

describe('timeframe visibility filtering', () => {
  it('supports all / current_and_lower / custom modes and legacy undefined defaults', () => {
    expect(isDrawingVisibleOnTimeframe(undefined, '15m')).toBe(true);
    expect(isDrawingVisibleOnTimeframe({ mode: 'all' }, '1d')).toBe(true);

    const lower = { mode: 'current_and_lower' as const, baseTimeframe: '1h' as const };
    expect(isDrawingVisibleOnTimeframe(lower, '1m')).toBe(true);
    expect(isDrawingVisibleOnTimeframe(lower, '15m')).toBe(true);
    expect(isDrawingVisibleOnTimeframe(lower, '1h')).toBe(true);
    expect(isDrawingVisibleOnTimeframe(lower, '4h')).toBe(false);
    expect(isDrawingVisibleOnTimeframe(lower, '1d')).toBe(false);
    expect(describeVisibility(lower)).toBe('≤ 1h');

    const custom = { mode: 'custom' as const, timeframes: ['1h' as const, '4h' as const] };
    expect(isDrawingVisibleOnTimeframe(custom, '15m')).toBe(false);
    expect(isDrawingVisibleOnTimeframe(custom, '1h')).toBe(true);
    expect(isDrawingVisibleOnTimeframe(custom, '4h')).toBe(true);
    expect(findClosestVisibleTimeframe(custom, '15m')).toBe('1h');
    expect(findClosestVisibleTimeframe(custom, '1d')).toBe('4h');
  });

  it('zero-loss persistence: editing/removing visible drawings never deletes hidden timeframe drawings', () => {
    const market = 'crypto' as const;
    const symbol = 'VIS_TEST_USDT';
    saveUserDrawings(market, symbol, []);

    const hidden1h: PersistedUserDrawing = {
      id: 'd_1h',
      name: 'horizontalStraightLine',
      points: [{ timestamp: 1000, value: 90000 }],
      config: { visibility: { mode: 'custom', timeframes: ['1h'] } },
      createdAt: 1,
      updatedAt: 1,
    };
    const visible15m: PersistedUserDrawing = {
      id: 'd_15m',
      name: 'horizontalStraightLine',
      points: [{ timestamp: 2000, value: 91000 }],
      config: { visibility: { mode: 'all' } },
      createdAt: 2,
      updatedAt: 2,
    };

    // Save both
    upsertUserDrawing(market, symbol, hidden1h);
    upsertUserDrawing(market, symbol, visible15m);

    // Simulate user editing & deleting visible15m while on 15m (where hidden1h is NOT mounted)
    patchUserDrawingById(market, symbol, 'd_15m', {
      points: [{ timestamp: 2000, value: 91500 }],
      alertPatch: { enabled: true, condition: 'cross_up' },
    });
    const afterPatch = loadUserDrawings(market, symbol);
    expect(afterPatch).toHaveLength(2);
    expect(afterPatch.find((d) => d.id === 'd_1h')?.points[0]?.value).toBe(90000);
    expect(afterPatch.find((d) => d.id === 'd_15m')?.points[0]?.value).toBe(91500);
    expect(afterPatch.find((d) => d.id === 'd_15m')?.config?.alert?.enabled).toBe(true);

    removeUserDrawingById(market, symbol, 'd_15m');
    const afterRemove = loadUserDrawings(market, symbol);
    expect(afterRemove).toHaveLength(1);
    expect(afterRemove[0]!.id).toBe('d_1h');

    saveUserDrawings(market, symbol, []);
  });
});
