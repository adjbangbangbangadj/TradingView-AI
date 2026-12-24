import { describe, expect, it } from 'vitest';
import { DrawingHistoryManager } from './drawingHistory';
import type { PersistedUserDrawing } from './userDrawings';

function makeLine(id: string, value: number, tf?: '1h'): PersistedUserDrawing {
  return {
    id,
    name: 'horizontalStraightLine',
    points: [{ timestamp: 1000, value }],
    config: tf ? { visibility: { mode: 'custom', timeframes: [tf] } } : { visibility: { mode: 'all' } },
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('DrawingHistoryManager', () => {
  it('supports undo/redo, clears future on new push, and preserves hidden-timeframe drawings', () => {
    const h = new DrawingHistoryManager(50);
    const key = 'crypto:BTCUSDT';
    const hidden1h = makeLine('h1', 100, '1h');
    const vis1 = makeLine('v1', 105);

    // Push state before deleting v1
    h.pushSnapshot(key, [hidden1h, vis1]);
    expect(h.getState(key)).toEqual({ canUndo: true, canRedo: false, pastCount: 1, futureCount: 0 });

    const undone = h.undo(key, [hidden1h]);
    expect(undone?.map((d) => d.id)).toEqual(['h1', 'v1']);
    expect(h.getState(key).canRedo).toBe(true);

    const redone = h.redo(key, [hidden1h, vis1]);
    expect(redone?.map((d) => d.id)).toEqual(['h1']);

    // Undo again then push a brand-new mutation -> future must clear
    h.undo(key, [hidden1h]);
    h.pushSnapshot(key, [hidden1h, vis1]);
    expect(h.getState(key).canRedo).toBe(false);
  });

  it('caps history depth at 50 and isolates stacks per instrument', () => {
    const h = new DrawingHistoryManager(50);
    for (let i = 0; i < 60; i++) {
      h.pushSnapshot('crypto:BTCUSDT', [makeLine(`d${i}`, i + 1)]);
    }
    expect(h.getState('crypto:BTCUSDT').pastCount).toBe(50);
    expect(h.getState('crypto:ETHUSDT').pastCount).toBe(0);

    // Deep-clone immutability check
    const src = [makeLine('x', 50)];
    h.pushSnapshot('crypto:ETHUSDT', src);
    src[0]!.points[0]!.value = 999;
    const restored = h.undo('crypto:ETHUSDT', []);
    expect(restored?.[0]?.points[0]?.value).toBe(50);
  });
});
