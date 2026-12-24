import type { OverlayMode } from 'klinecharts';
import type { DrawingAlertConfig } from './alertEngine';
import {
  DEFAULT_FIB_EXT_RATIOS,
  DEFAULT_FIB_TIME_ZONES,
  FIB_CHANNEL_PRESETS,
  FIB_PRESETS,
  type FibChannelPresetId,
  type FibPresetId,
  type MagnetMode,
  type PositionSide,
} from './fibonacciMath';
import type { TimeframeVisibility } from './visibility';
import type { MarketType, Timeframe } from '../types';

export const AI_GROUP_ID = 'ai_overlay';
export const USER_GROUP_ID = 'user_overlay';
export const BACKTEST_GROUP_ID = 'backtest_overlay';

export const AI_LINE_OVERLAY = 'aiPriceLine';
export const AI_RANGE_OVERLAY = 'aiPriceRange';
export const USER_RECT_OVERLAY = 'userRect';
export const BACKTEST_SIGNAL_OVERLAY = 'backtestSignal';
export const PRO_FIB_RETRACEMENT_OVERLAY = 'proFibRetracement';
export const PRO_FIB_EXTENSION_OVERLAY = 'proFibExtension';
export const PRO_FIB_CHANNEL_OVERLAY = 'proFibChannel';
export const PRO_FIB_TIME_ZONE_OVERLAY = 'proFibTimeZone';
export const HARMONIC_ABCD_OVERLAY = 'harmonicABCD';
export const HARMONIC_XABCD_OVERLAY = 'harmonicXABCD';
export const POSITION_PLAN_OVERLAY = 'positionPlan';
export const MEASURE_BOX_OVERLAY = 'measureBox';
export const PRO_FRVP_OVERLAY = 'proFRVP';
export const ANCHORED_VWAP_OVERLAY = 'anchoredVwap';
export const PRO_ZONE_BOX_OVERLAY = 'proZoneBox';
export const HORIZONTAL_RAY_OVERLAY = 'horizontalRay';
export const PATH_DRAWING_OVERLAY = 'pathDrawing';
export const TEXT_CALLOUT_OVERLAY = 'textCallout';

export type DrawingToolId =
  | 'pointer'
  | 'hline'
  | 'segment'
  | 'ray'
  | 'rect'
  | 'fib'
  | 'fibExt'
  | 'fibChannel'
  | 'fibTimeZone'
  | 'harmonicABCD'
  | 'harmonicXABCD'
  | 'frvp'
  | 'avwap'
  | 'zoneBox'
  | 'hray'
  | 'path'
  | 'callout'
  | 'longPos'
  | 'shortPos'
  | 'measure';

export type UserOverlayKind =
  | 'horizontalStraightLine'
  | 'segment'
  | 'rayLine'
  | typeof USER_RECT_OVERLAY
  | 'fibonacciLine'
  | typeof PRO_FIB_RETRACEMENT_OVERLAY
  | typeof PRO_FIB_EXTENSION_OVERLAY
  | typeof PRO_FIB_CHANNEL_OVERLAY
  | typeof PRO_FIB_TIME_ZONE_OVERLAY
  | typeof HARMONIC_ABCD_OVERLAY
  | typeof HARMONIC_XABCD_OVERLAY
  | typeof PRO_FRVP_OVERLAY
  | typeof ANCHORED_VWAP_OVERLAY
  | typeof PRO_ZONE_BOX_OVERLAY
  | typeof HORIZONTAL_RAY_OVERLAY
  | typeof PATH_DRAWING_OVERLAY
  | typeof TEXT_CALLOUT_OVERLAY
  | typeof POSITION_PLAN_OVERLAY
  | typeof MEASURE_BOX_OVERLAY;

export const TOOL_TO_OVERLAY: Record<Exclude<DrawingToolId, 'pointer'>, UserOverlayKind> = {
  hline: 'horizontalStraightLine',
  segment: 'segment',
  ray: 'rayLine',
  rect: USER_RECT_OVERLAY,
  fib: PRO_FIB_RETRACEMENT_OVERLAY,
  fibExt: PRO_FIB_EXTENSION_OVERLAY,
  fibChannel: PRO_FIB_CHANNEL_OVERLAY,
  fibTimeZone: PRO_FIB_TIME_ZONE_OVERLAY,
  harmonicABCD: HARMONIC_ABCD_OVERLAY,
  harmonicXABCD: HARMONIC_XABCD_OVERLAY,
  frvp: PRO_FRVP_OVERLAY,
  avwap: ANCHORED_VWAP_OVERLAY,
  zoneBox: PRO_ZONE_BOX_OVERLAY,
  hray: HORIZONTAL_RAY_OVERLAY,
  path: PATH_DRAWING_OVERLAY,
  callout: TEXT_CALLOUT_OVERLAY,
  longPos: POSITION_PLAN_OVERLAY,
  shortPos: POSITION_PLAN_OVERLAY,
  measure: MEASURE_BOX_OVERLAY,
};

export const USER_OVERLAY_NAMES: ReadonlySet<string> = new Set<string>([
  ...Object.values(TOOL_TO_OVERLAY),
  // Keep legacy built-in name supported for backwards-compatible persistence restoration
  'fibonacciLine',
]);

export const EDITABLE_AI_OVERLAY_NAMES: ReadonlySet<string> = new Set<string>([
  PRO_FIB_RETRACEMENT_OVERLAY,
  PRO_FIB_EXTENSION_OVERLAY,
  PRO_FIB_CHANNEL_OVERLAY,
  POSITION_PLAN_OVERLAY,
]);

export const MAGNET_MODE_TO_KLINE: Record<MagnetMode, OverlayMode> = {
  off: 'normal',
  weak: 'weak_magnet',
  strong: 'strong_magnet',
};

export const DRAWING_PALETTE = [
  '#38bdf8',
  '#f59e0b',
  '#10b981',
  '#f43f5e',
  '#a78bfa',
  '#94a3b8',
] as const;

export const DEFAULT_ACCOUNT_SIZE = 10_000;
export const DEFAULT_RISK_PCT = 1;

export interface DrawingConfig {
  color?: string;
  lineStyle?: 'solid' | 'dashed';
  locked?: boolean;
  // Fibonacci options
  preset?: FibPresetId;
  channelPreset?: FibChannelPresetId;
  ratios?: number[];
  timeSequence?: number[];
  logMode?: boolean;
  reverse?: boolean;
  extendLeft?: boolean;
  extendRight?: boolean;
  fillOpacity?: number;
  // Position Plan options
  side?: PositionSide;
  accountSize?: number;
  riskPct?: number;
  // Phase 2: Timeframe visibility & live price-touch alerts
  visibility?: TimeframeVisibility;
  alert?: DrawingAlertConfig;
  // Phase 3A: Volume tools & price-action annotations
  rowCount?: number;
  valueAreaPct?: number;
  showVwapBands?: boolean;
  vwapMultipliers?: number[];
  zoneSide?: 'demand' | 'supply';
  showMidline?: boolean;
  text?: string;
  // Phase 3B: Manual hide (distinct from timeframe `visibility`) & Object Tree custom label
  hidden?: boolean;
  name?: string;
}

export interface RiskSizingDefaults {
  accountSize: number;
  riskPct: number;
}

export function defaultDrawingConfig(
  kind: UserOverlayKind,
  side?: PositionSide,
  riskDefaults?: Partial<RiskSizingDefaults>,
): DrawingConfig {
  if (kind === PRO_FIB_RETRACEMENT_OVERLAY) {
    return {
      color: '#f59e0b',
      lineStyle: 'solid',
      locked: false,
      preset: 'classic',
      ratios: [...FIB_PRESETS.classic],
      logMode: false,
      reverse: false,
      extendRight: true,
      fillOpacity: 0.08,
      visibility: { mode: 'all' },
    };
  }
  if (kind === PRO_FIB_EXTENSION_OVERLAY) {
    return {
      color: '#a78bfa',
      lineStyle: 'solid',
      locked: false,
      ratios: [...DEFAULT_FIB_EXT_RATIOS],
      logMode: false,
      reverse: false,
      extendRight: true,
      fillOpacity: 0.06,
      visibility: { mode: 'all' },
    };
  }
  if (kind === PRO_FIB_CHANNEL_OVERLAY) {
    return {
      color: '#38bdf8',
      lineStyle: 'solid',
      locked: false,
      channelPreset: 'standard',
      ratios: [...FIB_CHANNEL_PRESETS.standard],
      logMode: false,
      extendLeft: false,
      extendRight: true,
      fillOpacity: 0.07,
      visibility: { mode: 'all' },
    };
  }
  if (kind === PRO_FIB_TIME_ZONE_OVERLAY) {
    return {
      color: '#f59e0b',
      lineStyle: 'dashed',
      locked: false,
      timeSequence: [...DEFAULT_FIB_TIME_ZONES],
      fillOpacity: 0.04,
      visibility: { mode: 'all' },
    };
  }
  if (kind === HARMONIC_ABCD_OVERLAY || kind === HARMONIC_XABCD_OVERLAY) {
    return {
      color: '#a78bfa',
      lineStyle: 'solid',
      locked: false,
      fillOpacity: 0.14,
      visibility: { mode: 'all' },
    };
  }
  if (kind === PRO_FRVP_OVERLAY) {
    return {
      color: '#f59e0b',
      lineStyle: 'solid',
      locked: false,
      rowCount: 24,
      valueAreaPct: 0.7,
      extendRight: false,
      fillOpacity: 0.25,
      visibility: { mode: 'all' },
    };
  }
  if (kind === ANCHORED_VWAP_OVERLAY) {
    return {
      color: '#fbbf24',
      lineStyle: 'solid',
      locked: false,
      showVwapBands: true,
      vwapMultipliers: [1, 2],
      fillOpacity: 0.08,
      visibility: { mode: 'all' },
    };
  }
  if (kind === PRO_ZONE_BOX_OVERLAY) {
    return {
      color: '#10b981',
      lineStyle: 'solid',
      locked: false,
      zoneSide: 'demand',
      showMidline: true,
      extendRight: true,
      text: '需求区',
      fillOpacity: 0.16,
      visibility: { mode: 'all' },
    };
  }
  if (kind === HORIZONTAL_RAY_OVERLAY) {
    return {
      color: '#38bdf8',
      lineStyle: 'solid',
      locked: false,
      text: '',
      visibility: { mode: 'all' },
    };
  }
  if (kind === PATH_DRAWING_OVERLAY) {
    return {
      color: '#38bdf8',
      lineStyle: 'solid',
      locked: false,
      visibility: { mode: 'all' },
    };
  }
  if (kind === TEXT_CALLOUT_OVERLAY) {
    return {
      color: '#f59e0b',
      lineStyle: 'solid',
      locked: false,
      text: '复盘标注',
      visibility: { mode: 'all' },
    };
  }
  if (kind === POSITION_PLAN_OVERLAY) {
    return {
      color: side === 'short' ? '#f43f5e' : '#10b981',
      lineStyle: 'solid',
      locked: false,
      side: side ?? 'long',
      accountSize:
        riskDefaults?.accountSize && riskDefaults.accountSize > 0
          ? riskDefaults.accountSize
          : DEFAULT_ACCOUNT_SIZE,
      riskPct:
        riskDefaults?.riskPct && riskDefaults.riskPct > 0
          ? riskDefaults.riskPct
          : DEFAULT_RISK_PCT,
      visibility: { mode: 'all' },
    };
  }
  if (kind === MEASURE_BOX_OVERLAY) {
    return {
      color: '#38bdf8',
      lineStyle: 'dashed',
      locked: false,
      visibility: { mode: 'all' },
    };
  }
  return {
    color: '#38bdf8',
    lineStyle: 'solid',
    locked: false,
    visibility: { mode: 'all' },
  };
}

export interface DrawingExtendData {
  createdAt?: number;
  label?: string;
  color?: string;
  style?: 'solid' | 'dashed';
  market?: MarketType;
  symbol?: string;
  timeframe?: Timeframe;
  config?: DrawingConfig;
}

export interface AiOverlayExtend extends DrawingExtendData {
  label: string;
  color: string;
  style?: 'solid' | 'dashed';
}

export interface BacktestSignalExtend {
  side: 'BUY' | 'SELL';
  label: string;
  price?: number;
}
