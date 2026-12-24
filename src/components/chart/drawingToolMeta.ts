'use client';

import {
  Activity,
  AlignJustify,
  ArrowDownRight,
  ArrowRightToLine,
  ArrowUpRight,
  BarChartHorizontal,
  Box,
  Clock,
  GitBranch,
  MessageSquarePlus,
  Minus,
  MousePointer2,
  MoveUpRight,
  Route,
  Ruler,
  SlidersHorizontal,
  Slash,
  Square,
  Triangle,
  Waypoints,
} from 'lucide-react';
import type { DrawingToolId } from '@/lib/chart/constants';

export interface DrawingToolDef {
  id: DrawingToolId;
  label: string;
  shortLabel?: string;
  shortcut?: string;
  icon: typeof MousePointer2;
  accent?: string;
}

export const BASIC_TOOLS: DrawingToolDef[] = [
  { id: 'pointer', label: '选择 / 指针 (Esc)', shortLabel: '指针', icon: MousePointer2 },
  { id: 'hline', label: '水平线 (点击 1 次)', shortLabel: '水平线', icon: Minus },
  { id: 'segment', label: '趋势线段 (Alt+T · 点击 2 次)', shortLabel: '趋势线', shortcut: 'Alt+T', icon: Slash },
  { id: 'ray', label: '趋势射线 (点击 2 次)', shortLabel: '趋势射线', icon: MoveUpRight },
  { id: 'rect', label: '价格区间矩形 (点击 2 次)', shortLabel: '矩形', icon: Square },
];

export const FIB_GROUP: DrawingToolDef[] = [
  { id: 'fib', label: '增强斐波那契回撤 (Alt+F · 2 点)', shortLabel: '回撤', shortcut: 'Alt+F', icon: AlignJustify },
  { id: 'fibExt', label: '三点趋势斐波那契扩展 (3 点)', shortLabel: '趋势扩展', icon: GitBranch },
  { id: 'fibChannel', label: '斐波那契平行通道 (3 点)', shortLabel: '通道', icon: SlidersHorizontal },
  { id: 'fibTimeZone', label: '斐波那契时间周期 (2 点·未来投影)', shortLabel: '时间周期', icon: Clock },
];

export const HARMONIC_GROUP: DrawingToolDef[] = [
  { id: 'harmonicABCD', label: '谐波 ABCD 形态 (4 点)', shortLabel: 'ABCD 形态', icon: Triangle },
  { id: 'harmonicXABCD', label: '谐波 XABCD 形态 (5 点·自动识别)', shortLabel: 'XABCD 形态', icon: Waypoints },
];

export const VOLUME_GROUP: DrawingToolDef[] = [
  { id: 'frvp', label: '固定范围成交量分布 FRVP (2 点)', shortLabel: 'FRVP', icon: BarChartHorizontal },
  { id: 'avwap', label: '锚定 VWAP (Alt+V · 1 点)', shortLabel: 'AVWAP', shortcut: 'Alt+V', icon: Activity },
];

export const ANNOT_GROUP: DrawingToolDef[] = [
  { id: 'zoneBox', label: '增强供需区矩形 (2 点·50%中轴)', shortLabel: '供需区', icon: Box },
  { id: 'hray', label: '水平射线 (Alt+H · 1 点向右延伸)', shortLabel: '水平射线', shortcut: 'Alt+H', icon: ArrowRightToLine },
  { id: 'path', label: '路径推演折线 (双击/Enter 完成)', shortLabel: '路径推演', icon: Route },
  { id: 'callout', label: '文本批注卡片 (2 点)', shortLabel: '文本批注', icon: MessageSquarePlus },
];

export const TRADE_TOOLS: DrawingToolDef[] = [
  { id: 'longPos', label: '多头盈亏比推演箱 (Entry → TP → SL)', shortLabel: '多头计划', icon: ArrowUpRight, accent: 'text-emerald-400' },
  { id: 'shortPos', label: '空头盈亏比推演箱 (Entry → TP → SL)', shortLabel: '空头计划', icon: ArrowDownRight, accent: 'text-rose-400' },
  { id: 'measure', label: '价格与时间测量尺 (点击 2 次)', shortLabel: '测量尺', icon: Ruler },
];

export const ALL_DRAWING_TOOLS: DrawingToolDef[] = [
  ...BASIC_TOOLS,
  ...FIB_GROUP,
  ...HARMONIC_GROUP,
  ...VOLUME_GROUP,
  ...ANNOT_GROUP,
  ...TRADE_TOOLS,
];

export const TOOL_DEF_BY_ID: Record<DrawingToolId, DrawingToolDef> = Object.fromEntries(
  ALL_DRAWING_TOOLS.map((t) => [t.id, t]),
) as Record<DrawingToolId, DrawingToolDef>;
