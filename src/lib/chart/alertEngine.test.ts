import { describe, expect, it } from 'vitest';
import {
  detectCrossing,
  evaluateDrawingAlerts,
  resolveAlertTargets,
} from './alertEngine';
import {
  ANCHORED_VWAP_OVERLAY,
  HARMONIC_XABCD_OVERLAY,
  HORIZONTAL_RAY_OVERLAY,
  POSITION_PLAN_OVERLAY,
  PRO_FIB_CHANNEL_OVERLAY,
  PRO_FRVP_OVERLAY,
  PRO_ZONE_BOX_OVERLAY,
} from './constants';
import type { PersistedUserDrawing } from './userDrawings';
import type { Candle } from '../types';

const candles: Candle[] = Array.from({ length: 20 }, (_, i) => ({
  timestamp: (i + 1) * 60_000,
  open: 100 + i,
  high: 102 + i,
  low: 99 + i,
  close: 101 + i,
  volume: 10,
}));

describe('detectCrossing', () => {
  it('detects up, down, and either crossings accurately', () => {
    expect(detectCrossing(99, 101, 100, 'cross_up')).toBe('up');
    expect(detectCrossing(101, 99, 100, 'cross_up')).toBeNull();
    expect(detectCrossing(101, 99, 100, 'cross_down')).toBe('down');
    expect(detectCrossing(99, 101, 100, 'cross_down')).toBeNull();
    expect(detectCrossing(99, 101, 100, 'cross_either')).toBe('up');
    expect(detectCrossing(101, 99, 100, 'cross_either')).toBe('down');
    expect(detectCrossing(100, 100, 100, 'cross_either')).toBeNull();
  });
});

describe('evaluateDrawingAlerts', () => {
  it('never fires when prevPrice is null (initial history load protection)', () => {
    const hline: PersistedUserDrawing = {
      id: 'h1',
      name: 'horizontalStraightLine',
      points: [{ timestamp: candles[0]!.timestamp, value: 100 }],
      config: { alert: { enabled: true, condition: 'cross_either', triggerMode: 'once' } },
      createdAt: 1,
      updatedAt: 1,
    };
    const hits = evaluateDrawingAlerts({
      drawings: [hline],
      prevPrice: null,
      currPrice: 105,
      currentBarTs: candles[19]!.timestamp,
      currentBarIndex: 19,
      candles,
    });
    expect(hits).toEqual([]);
  });

  it('enforces once auto-disable and once_per_bar debounce', () => {
    const onceLine: PersistedUserDrawing = {
      id: 'h_once',
      name: 'horizontalStraightLine',
      points: [{ timestamp: candles[0]!.timestamp, value: 105 }],
      config: { alert: { enabled: true, condition: 'cross_up', triggerMode: 'once' } },
      createdAt: 1,
      updatedAt: 1,
    };
    const hit1 = evaluateDrawingAlerts({
      drawings: [onceLine],
      prevPrice: 104,
      currPrice: 106,
      currentBarTs: candles[19]!.timestamp,
      currentBarIndex: 19,
      candles,
      now: 1234,
    });
    expect(hit1).toHaveLength(1);
    expect(hit1[0]!.direction).toBe('up');
    expect(hit1[0]!.alertPatch.enabled).toBe(false);

    const perBarLine: PersistedUserDrawing = {
      id: 'h_bar',
      name: 'horizontalStraightLine',
      points: [{ timestamp: candles[0]!.timestamp, value: 105 }],
      config: {
        alert: {
          enabled: true,
          condition: 'cross_either',
          triggerMode: 'once_per_bar',
          lastTriggeredBarTs: candles[19]!.timestamp,
        },
      },
      createdAt: 1,
      updatedAt: 1,
    };
    // Same bar -> skipped
    expect(
      evaluateDrawingAlerts({
        drawings: [perBarLine],
        prevPrice: 104,
        currPrice: 106,
        currentBarTs: candles[19]!.timestamp,
        currentBarIndex: 19,
        candles,
      }),
    ).toHaveLength(0);
    // Next bar -> fires again
    expect(
      evaluateDrawingAlerts({
        drawings: [perBarLine],
        prevPrice: 104,
        currPrice: 106,
        currentBarTs: candles[19]!.timestamp + 60_000,
        currentBarIndex: 20,
        candles,
      }),
    ).toHaveLength(1);
  });

  it('dynamically evaluates rayLine, positionPlan, harmonic D/PRZ, and out-of-window proFibChannel via timestamp fallback (no NaN)', () => {
    const ray: PersistedUserDrawing = {
      id: 'r1',
      name: 'rayLine',
      points: [
        { timestamp: candles[0]!.timestamp, value: 100 },
        { timestamp: candles[10]!.timestamp, value: 110 },
      ],
      createdAt: 1,
      updatedAt: 1,
    };
    // Extrapolated to bar 19 (timestamp 20*60_000): slope=1 per bar => 119
    const rayTargets = resolveAlertTargets(ray, candles, 19, candles[19]!.timestamp);
    expect(rayTargets[0]!.price).toBeCloseTo(119, 6);

    const pos: PersistedUserDrawing = {
      id: 'p1',
      name: POSITION_PLAN_OVERLAY,
      points: [
        { timestamp: candles[5]!.timestamp, value: 110 },
        { timestamp: candles[15]!.timestamp, value: 120 },
        { timestamp: candles[15]!.timestamp, value: 105 },
      ],
      createdAt: 1,
      updatedAt: 1,
    };
    expect(resolveAlertTargets(pos, candles, 19, candles[19]!.timestamp).map((t) => t.price)).toEqual([
      110, 120, 105,
    ]);

    const harmonic: PersistedUserDrawing = {
      id: 'x1',
      name: HARMONIC_XABCD_OVERLAY,
      points: [
        { timestamp: 1, value: 100 },
        { timestamp: 2, value: 200 },
        { timestamp: 3, value: 138.2 },
        { timestamp: 4, value: 176.4 },
        { timestamp: 5, value: 121.4 },
      ],
      createdAt: 1,
      updatedAt: 1,
    };
    expect(resolveAlertTargets(harmonic, candles, 19, candles[19]!.timestamp)).toEqual([
      { label: '谐波 D/PRZ', price: 121.4 },
    ]);

    // Channel with anchors OLDER than the loaded candle window -> safe timestamp interpolation!
    const oldChannel: PersistedUserDrawing = {
      id: 'ch_old',
      name: PRO_FIB_CHANNEL_OVERLAY,
      points: [
        { timestamp: 0, value: 100 },
        { timestamp: 60_000, value: 101 },
        { timestamp: 0, value: 110 },
      ],
      config: { ratios: [0, 1] },
      createdAt: 1,
      updatedAt: 1,
    };
    // At t = 20*60_000 (1_200_000), baseline=120, upper=130
    const chTargets = resolveAlertTargets(oldChannel, candles, 19, 1_200_000);
    expect(chTargets).toHaveLength(2);
    expect(chTargets[0]!.price).toBeCloseTo(120, 4);
    expect(chTargets[1]!.price).toBeCloseTo(130, 4);

    // Degenerate zero-dt channel -> silently returns [] (never NaN!)
    const badChannel: PersistedUserDrawing = {
      ...oldChannel,
      id: 'ch_bad',
      points: [
        { timestamp: 5000, value: 100 },
        { timestamp: 5000, value: 110 },
        { timestamp: 6000, value: 120 },
      ],
    };
    expect(resolveAlertTargets(badChannel, candles, 19, 1_200_000)).toEqual([]);
  });

  it('resolves alert targets for proFRVP, anchoredVwap, proZoneBox, and horizontalRay', () => {
    const frvp: PersistedUserDrawing = {
      id: 'frvp1',
      name: PRO_FRVP_OVERLAY,
      points: [
        { timestamp: candles[2]!.timestamp, value: 102 },
        { timestamp: candles[12]!.timestamp, value: 112 },
      ],
      createdAt: 1,
      updatedAt: 1,
    };
    const frvpTargets = resolveAlertTargets(frvp, candles, 19, candles[19]!.timestamp);
    expect(frvpTargets.map((t) => t.label)).toEqual(['FRVP POC', 'FRVP VAH', 'FRVP VAL']);

    const avwap: PersistedUserDrawing = {
      id: 'av1',
      name: ANCHORED_VWAP_OVERLAY,
      points: [{ timestamp: candles[0]!.timestamp, value: 100 }],
      createdAt: 1,
      updatedAt: 1,
    };
    const avTargets = resolveAlertTargets(avwap, candles, 19, candles[19]!.timestamp);
    expect(avTargets).toHaveLength(1);
    expect(avTargets[0]!.label).toBe('AVWAP');
    expect(avTargets[0]!.price).toBeGreaterThan(100);

    const zone: PersistedUserDrawing = {
      id: 'z1',
      name: PRO_ZONE_BOX_OVERLAY,
      points: [
        { timestamp: candles[5]!.timestamp, value: 100 },
        { timestamp: candles[10]!.timestamp, value: 108 },
      ],
      config: { text: '4H需求' },
      createdAt: 1,
      updatedAt: 1,
    };
    expect(resolveAlertTargets(zone, candles, 19, candles[19]!.timestamp)).toEqual([
      { label: '4H需求 上沿', price: 108 },
      { label: '4H需求 下沿', price: 100 },
    ]);

    const hray: PersistedUserDrawing = {
      id: 'hr1',
      name: HORIZONTAL_RAY_OVERLAY,
      points: [{ timestamp: candles[10]!.timestamp, value: 115 }],
      config: { text: 'BOS' },
      createdAt: 1,
      updatedAt: 1,
    };
    // Before ray start timestamp -> skipped
    expect(resolveAlertTargets(hray, candles, 5, candles[5]!.timestamp)).toEqual([]);
    // After ray start timestamp -> active
    expect(resolveAlertTargets(hray, candles, 19, candles[19]!.timestamp)).toEqual([
      { label: 'BOS', price: 115 },
    ]);
  });
});
