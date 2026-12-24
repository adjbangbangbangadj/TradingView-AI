import type { PersistedUserDrawing } from './userDrawings';

export const MAX_DRAWING_HISTORY = 50;

interface HistoryStack {
  past: PersistedUserDrawing[][];
  future: PersistedUserDrawing[][];
}

function deepCloneDrawing(d: PersistedUserDrawing): PersistedUserDrawing {
  return {
    ...d,
    points: d.points.map((p) => ({ ...p })),
    config: d.config
      ? {
          ...d.config,
          ...(Array.isArray(d.config.ratios) ? { ratios: [...d.config.ratios] } : {}),
          ...(Array.isArray(d.config.timeSequence) ? { timeSequence: [...d.config.timeSequence] } : {}),
          ...(Array.isArray(d.config.vwapMultipliers)
            ? { vwapMultipliers: [...d.config.vwapMultipliers] }
            : {}),
          ...(d.config.visibility
            ? {
                visibility: {
                  ...d.config.visibility,
                  ...(Array.isArray(d.config.visibility.timeframes)
                    ? { timeframes: [...d.config.visibility.timeframes] }
                    : {}),
                },
              }
            : {}),
          ...(d.config.alert ? { alert: { ...d.config.alert } } : {}),
        }
      : undefined,
  };
}

export function cloneDrawingSnapshot(drawings: readonly PersistedUserDrawing[]): PersistedUserDrawing[] {
  return drawings.map(deepCloneDrawing);
}

/**
 * Pure, DOM-free immutable snapshot undo/redo manager scoped by `(market:symbol)`.
 *
 * Each entry stores the FULL `userDrawings` array for that instrument so
 * undoing/redoing on one timeframe NEVER loses drawings hidden on other timeframes.
 */
export class DrawingHistoryManager {
  private readonly stacks = new Map<string, HistoryStack>();
  private readonly maxDepth: number;

  constructor(maxDepth = MAX_DRAWING_HISTORY) {
    this.maxDepth = Math.max(1, maxDepth);
  }

  private getOrCreate(key: string): HistoryStack {
    let st = this.stacks.get(key);
    if (!st) {
      st = { past: [], future: [] };
      this.stacks.set(key, st);
    }
    return st;
  }

  /** Record the previous full snapshot BEFORE a mutating user-drawing operation. */
  pushSnapshot(key: string, prevSnapshot: readonly PersistedUserDrawing[]): void {
    const st = this.getOrCreate(key);
    st.past.push(cloneDrawingSnapshot(prevSnapshot));
    if (st.past.length > this.maxDepth) {
      st.past.splice(0, st.past.length - this.maxDepth);
    }
    st.future = [];
  }

  /** Pop the latest past snapshot, pushing `currentSnapshot` onto `future`. */
  undo(key: string, currentSnapshot: readonly PersistedUserDrawing[]): PersistedUserDrawing[] | null {
    const st = this.stacks.get(key);
    if (!st || st.past.length === 0) return null;
    const prev = st.past.pop()!;
    st.future.push(cloneDrawingSnapshot(currentSnapshot));
    if (st.future.length > this.maxDepth) {
      st.future.splice(0, st.future.length - this.maxDepth);
    }
    return cloneDrawingSnapshot(prev);
  }

  /** Pop the latest future snapshot, pushing `currentSnapshot` onto `past`. */
  redo(key: string, currentSnapshot: readonly PersistedUserDrawing[]): PersistedUserDrawing[] | null {
    const st = this.stacks.get(key);
    if (!st || st.future.length === 0) return null;
    const next = st.future.pop()!;
    st.past.push(cloneDrawingSnapshot(currentSnapshot));
    if (st.past.length > this.maxDepth) {
      st.past.splice(0, st.past.length - this.maxDepth);
    }
    return cloneDrawingSnapshot(next);
  }

  getState(key: string): { canUndo: boolean; canRedo: boolean; pastCount: number; futureCount: number } {
    const st = this.stacks.get(key);
    const pastCount = st?.past.length ?? 0;
    const futureCount = st?.future.length ?? 0;
    return {
      canUndo: pastCount > 0,
      canRedo: futureCount > 0,
      pastCount,
      futureCount,
    };
  }

  clear(key?: string): void {
    if (key === undefined) this.stacks.clear();
    else this.stacks.delete(key);
  }
}

export const drawingHistory = new DrawingHistoryManager(MAX_DRAWING_HISTORY);
