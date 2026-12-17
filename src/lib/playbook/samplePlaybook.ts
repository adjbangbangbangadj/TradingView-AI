import type { PlaybookDoc } from './types';

export const SAMPLE_PINNED_ID = 'sample-core-rules';
export const SAMPLE_PLAYBOOK_ID = 'sample-ema-atr-playbook';

export const SAMPLE_CORE_RULES: PlaybookDoc = {
  id: SAMPLE_PINNED_ID,
  title: '核心交易铁律',
  enabled: true,
  isPinned: true,
  updatedAt: 1700000000000,
  content: `## 不可违背的铁律
1. 严禁逆主趋势重仓抄底或摸顶：价格与 EMA20/EMA50 方向冲突时一律以观望为主。
2. 严禁在 RSI14 > 72 时追多，或 RSI14 < 28 时追空。
3. 任何单笔交易盈亏比（R:R）低于 2:1 一律放弃，不满足条件必须明确输出“观望”。
4. 止损必须结合 ATR14 与结构摆动低点/高点设置，绝不裸奔扛单。`,
};

export const SAMPLE_PLAYBOOK_DOC: PlaybookDoc = {
  id: SAMPLE_PLAYBOOK_ID,
  title: '双均线回踩 + ATR 风控手册',
  enabled: true,
  isPinned: false,
  updatedAt: 1700000001000,
  content: `# 双均线回踩 + ATR 风控手册

## 趋势过滤条件
- 多头趋势定义：EMA20 > EMA50 且两者均保持上行或走平，收盘价位于 EMA50 上方，且摆动低点（Swing Lows）呈抬高结构（HL）。
- 空头趋势定义：EMA20 < EMA50，收盘价位于 EMA50 下方，且摆动高点（Swing Highs）呈降低结构（LH）。
- 均线缠绕或价格在 EMA20/EMA50 之间无序穿梭时，视为震荡市，禁止追突破。

## 入场条件（回踩确认）
- 多头入场：价格顺势回踩至 EMA20 附近或前一个有效支撑位（Swing Low），同时出现实体止跌阳线或长下影线拒绝信号。
- 动能过滤：做多时 RSI14 须处于 45–68 健康区间；若 RSI14 > 72 属于超买区，禁止直接追多，需等待回踩。
- 禁止在距离前高阻力位不足 1×ATR14 空间时追多。

## 止损与仓位（ATR 风控）
- 初始止损（SL）设置：放在入场结构位外侧，且止损距离须位于 1.2×ATR14 至 2.0×ATR14 之间。
- 若结构止损小于 0.8×ATR14，容易被正常噪音扫损，需适当外移或放弃该笔交易。
- 单笔最大亏损严格控制在账户总权益的 1% 以内。

## 止盈与盈亏比规划
- 第一目标位（TP1）设在前高/前低关键流动性区域，盈亏比须 ≥ 2:1；否则宁可观望。
- 价格到达 1.5R 后将止损移至保本位（Break-even），剩余仓位用 EMA20 移动追踪止盈。

## 禁止交易清单（触发观望）
- 价格处于窄幅无方向横盘（ATR 持续极度萎缩且无放量突破）时：观望。
- 关键支撑/阻力位尚未回测确认，或当前价位于区间中轴（盈亏比不足 2:1）时：观望 / 不满足入场条件。`,
};
