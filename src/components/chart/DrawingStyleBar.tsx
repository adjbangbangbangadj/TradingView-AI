'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  BookmarkPlus,
  ChevronDown,
  Copy,
  Crosshair,
  Eye,
  Lock,
  Sparkles,
  Trash2,
  Unlock,
} from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import {
  DEFAULT_ALERT_CONFIG,
  type AlertCondition,
  type AlertTriggerMode,
} from '@/lib/chart/alertEngine';
import {
  AI_GROUP_ID,
  ANCHORED_VWAP_OVERLAY,
  DRAWING_PALETTE,
  HARMONIC_ABCD_OVERLAY,
  HARMONIC_XABCD_OVERLAY,
  HORIZONTAL_RAY_OVERLAY,
  POSITION_PLAN_OVERLAY,
  PRO_FIB_CHANNEL_OVERLAY,
  PRO_FIB_EXTENSION_OVERLAY,
  PRO_FIB_RETRACEMENT_OVERLAY,
  PRO_FIB_TIME_ZONE_OVERLAY,
  PRO_FRVP_OVERLAY,
  PRO_ZONE_BOX_OVERLAY,
  TEXT_CALLOUT_OVERLAY,
} from '@/lib/chart/constants';
import type { SelectedOverlaySnapshot } from '@/lib/chart/controller';
import {
  ALL_FIB_EXT_RATIOS,
  ALL_FIB_RETRACEMENT_RATIOS,
  computePositionPlan,
  DEFAULT_FIB_TIME_ZONES,
  FIB_CHANNEL_PRESET_LABELS,
  FIB_CHANNEL_PRESETS,
  FIB_PRESET_LABELS,
  FIB_PRESETS,
  formatRatioLabel,
  type FibChannelPresetId,
  type FibPresetId,
} from '@/lib/chart/fibonacciMath';
import { describeVisibility, type VisibilityMode } from '@/lib/chart/visibility';
import { useChartStore } from '@/lib/store/chartStore';
import { useMarketStore } from '@/lib/store/marketStore';
import { TIMEFRAMES, type Timeframe } from '@/lib/types';

function buildPlanEvaluationPrompt(snap: SelectedOverlaySnapshot): string {
  const [p0, p1, p2] = snap.points;
  const side = snap.config.side ?? 'long';
  const sideText = side === 'long' ? '多头' : '空头';
  const entry = p0?.value ?? 0;
  const tp = p1?.value ?? 0;
  const sl = p2?.value ?? 0;
  const m = computePositionPlan({
    side,
    entry,
    takeProfit: tp,
    stopLoss: sl,
    accountSize: snap.config.accountSize,
    riskPct: snap.config.riskPct,
  });
  const rr = m.rrRatio !== null ? `1:${m.rrRatio.toFixed(2)}` : 'NA';
  const stopPct = m.riskPctMove !== null ? `-${m.riskPctMove.toFixed(2)}%` : 'NA';
  const targetPct = m.rewardPctMove !== null ? `+${m.rewardPctMove.toFixed(2)}%` : 'NA';
  const qty = m.suggestedQty !== null ? m.suggestedQty.toFixed(4) : 'NA';
  return (
    `请评估我在图表上选中的${sideText}交易计划（见 CHART CONTEXT 中对应 positionPlan 与周边斐波那契位）：` +
    `入场 ${entry}、止损 ${sl}（${stopPct}）、止盈 ${tp}（${targetPct}）、盈亏比 ${rr}、` +
    `资金 ${m.accountSize} / 单笔风险 ${m.riskPct}%（建议仓位 ${qty}）。` +
    '请结合当前趋势结构、摆动高低点、ATR14 与斐波那契关键位，评估该止损/止盈位置是否合理、是否存在优化空间，并给出明确风控建议。'
  );
}

const ALERT_CAPABLE = new Set([
  'horizontalStraightLine',
  'segment',
  'rayLine',
  'userRect',
  'fibonacciLine',
  PRO_FIB_RETRACEMENT_OVERLAY,
  PRO_FIB_EXTENSION_OVERLAY,
  PRO_FIB_CHANNEL_OVERLAY,
  PRO_FRVP_OVERLAY,
  ANCHORED_VWAP_OVERLAY,
  PRO_ZONE_BOX_OVERLAY,
  HORIZONTAL_RAY_OVERLAY,
  POSITION_PLAN_OVERLAY,
  HARMONIC_ABCD_OVERLAY,
  HARMONIC_XABCD_OVERLAY,
]);

export function DrawingStyleBar({
  onEvaluatePlan,
  offsetTopClass = 'top-2',
}: {
  onEvaluatePlan?: (prompt: string) => void;
  offsetTopClass?: string;
}) {
  const selected = useChartStore((s) => s.selectedOverlay);
  const objectTreeOpen = useChartStore((s) => s.objectTreeOpen);
  const setCoordinatesTargetId = useChartStore((s) => s.setCoordinatesTargetId);
  const currentTf = useMarketStore((s) => s.timeframe);
  const { getController } = useChartController();

  const [openPopover, setOpenPopover] = useState<'levels' | 'visibility' | 'alert' | null>(null);
  const [accountDraft, setAccountDraft] = useState('');
  const [riskDraft, setRiskDraft] = useState('');
  const [alertNoteDraft, setAlertNoteDraft] = useState('');
  const [textDraft, setTextDraft] = useState('');
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setOpenPopover(null);
    if (selected?.name === POSITION_PLAN_OVERLAY) {
      setAccountDraft(String(selected.config.accountSize ?? 10000));
      setRiskDraft(String(selected.config.riskPct ?? 1));
    }
    setAlertNoteDraft(selected?.config.alert?.note ?? '');
    setTextDraft(selected?.config.text ?? '');
  }, [
    selected?.id,
    selected?.name,
    selected?.config.accountSize,
    selected?.config.riskPct,
    selected?.config.alert?.note,
    selected?.config.text,
  ]);

  useEffect(() => {
    if (!openPopover) return;
    const onDocDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [openPopover]);

  if (!selected) return null;

  const ctl = getController();
  const cfg = selected.config;
  const isFibRet = selected.name === PRO_FIB_RETRACEMENT_OVERLAY;
  const isFibExt = selected.name === PRO_FIB_EXTENSION_OVERLAY;
  const isFibCh = selected.name === PRO_FIB_CHANNEL_OVERLAY;
  const isFibTz = selected.name === PRO_FIB_TIME_ZONE_OVERLAY;
  const isFrvp = selected.name === PRO_FRVP_OVERLAY;
  const isAvwap = selected.name === ANCHORED_VWAP_OVERLAY;
  const isZoneBox = selected.name === PRO_ZONE_BOX_OVERLAY;
  const isHRay = selected.name === HORIZONTAL_RAY_OVERLAY;
  const isCallout = selected.name === TEXT_CALLOUT_OVERLAY;
  const isFib = isFibRet || isFibExt || isFibCh;
  const isPos = selected.name === POSITION_PLAN_OVERLAY;
  const isAiOverlay = selected.groupId === AI_GROUP_ID;
  const canAlert = !isAiOverlay && ALERT_CAPABLE.has(selected.name);

  const update = (patch: Parameters<NonNullable<typeof ctl>['updateOverlayConfig']>[1]) => {
    getController()?.updateOverlayConfig(selected.id, patch);
  };

  const activeRatios =
    cfg.ratios ??
    (isFibCh
      ? [...FIB_CHANNEL_PRESETS.standard]
      : isFibExt
        ? ALL_FIB_EXT_RATIOS
        : [...FIB_PRESETS.classic]);
  const allCandidateRatios = isFibCh
    ? [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2.618]
    : isFibExt
      ? ALL_FIB_EXT_RATIOS
      : ALL_FIB_RETRACEMENT_RATIOS;

  const toggleRatio = (ratio: number) => {
    const exists = activeRatios.some((r) => Math.abs(r - ratio) < 1e-4);
    const next = exists
      ? activeRatios.filter((r) => Math.abs(r - ratio) >= 1e-4)
      : [...activeRatios, ratio].sort((a, b) => a - b);
    if (next.length === 0) return;
    update({ ratios: next });
  };

  const toggleTimeZoneNum = (n: number) => {
    const cur = cfg.timeSequence ?? [...DEFAULT_FIB_TIME_ZONES];
    const exists = cur.includes(n);
    const next = exists ? cur.filter((x) => x !== n) : [...cur, n].sort((a, b) => a - b);
    if (next.length === 0) return;
    update({ timeSequence: next });
  };

  const vis = cfg.visibility ?? { mode: 'all' as VisibilityMode };
  const setVisMode = (mode: VisibilityMode) => {
    if (mode === 'all') update({ visibility: { mode: 'all' } });
    else if (mode === 'current_and_lower')
      update({ visibility: { mode: 'current_and_lower', baseTimeframe: currentTf } });
    else
      update({
        visibility: {
          mode: 'custom',
          timeframes: vis.timeframes && vis.timeframes.length > 0 ? vis.timeframes : [currentTf],
        },
      });
  };
  const toggleCustomTf = (tf: Timeframe) => {
    const cur = vis.timeframes ?? [currentTf];
    const exists = cur.includes(tf);
    const next = exists ? cur.filter((t) => t !== tf) : [...cur, tf];
    if (next.length === 0) return;
    update({ visibility: { mode: 'custom', timeframes: next } });
  };

  const alertCfg = cfg.alert ?? DEFAULT_ALERT_CONFIG;
  const updateAlert = (patch: Partial<typeof DEFAULT_ALERT_CONFIG>) => {
    update({ alert: { ...alertCfg, ...patch } });
  };

  const commitAccount = () => {
    const val = Number(accountDraft);
    if (Number.isFinite(val) && val > 0) update({ accountSize: val });
    else setAccountDraft(String(cfg.accountSize ?? 10000));
  };

  const commitRisk = () => {
    const val = Number(riskDraft);
    if (Number.isFinite(val) && val > 0 && val <= 100) update({ riskPct: val });
    else setRiskDraft(String(cfg.riskPct ?? 1));
  };

  return (
    <div
      ref={barRef}
      data-testid="drawing-style-bar"
      data-overlay-name={selected.name}
      data-overlay-group={selected.groupId}
      className={`pointer-events-auto absolute ${offsetTopClass} z-20 flex h-8 -translate-x-1/2 flex-nowrap items-center gap-1 whitespace-nowrap rounded-lg border border-slate-700/90 bg-[#121826]/95 px-2 text-[11px] text-slate-200 shadow-2xl backdrop-blur ${
        objectTreeOpen
          ? 'left-[calc(50%-8rem)] max-w-[calc(100%-17rem)]'
          : 'left-1/2 max-w-[98%]'
      }`}
    >
      {isAiOverlay && (
        <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[10px] font-semibold text-amber-300">
          AI
        </span>
      )}

      {/* Color swatches */}
      <div className="flex items-center gap-1">
        {DRAWING_PALETTE.map((hex) => (
          <button
            key={hex}
            type="button"
            onClick={() => update({ color: hex })}
            title={`颜色 ${hex}`}
            data-testid={`style-color-${hex.slice(1)}`}
            className={`h-3 w-3 rounded-full border transition ${
              (cfg.color ?? '').toLowerCase() === hex.toLowerCase()
                ? 'scale-110 border-white ring-1 ring-white/50'
                : 'border-slate-700 opacity-80 hover:opacity-100'
            }`}
            style={{ backgroundColor: hex }}
          />
        ))}
      </div>

      <div className="h-3.5 w-px bg-slate-700/80" />

      {/* Line style toggle */}
      <button
        type="button"
        onClick={() => update({ lineStyle: cfg.lineStyle === 'dashed' ? 'solid' : 'dashed' })}
        data-testid="style-toggle-linestyle"
        className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 hover:border-slate-500 hover:text-white"
        title="切换实线 / 虚线"
      >
        {cfg.lineStyle === 'dashed' ? '虚线' : '实线'}
      </button>

      {/* Fibonacci / Channel specific controls */}
      {isFib && (
        <>
          <div className="h-3.5 w-px bg-slate-700/80" />
          {isFibRet && (
            <select
              aria-label="斐波那契模板"
              data-testid="style-fib-preset"
              value={cfg.preset ?? 'classic'}
              onChange={(e) => {
                const preset = e.target.value as FibPresetId;
                update({ preset, ratios: [...FIB_PRESETS[preset]] });
              }}
              className="rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[10px] text-slate-200 focus:border-amber-400 focus:outline-none"
            >
              {(['classic', 'price_action', 'golden_zone'] as FibPresetId[]).map((id) => (
                <option key={id} value={id}>
                  {FIB_PRESET_LABELS[id]}
                </option>
              ))}
            </select>
          )}

          {isFibCh && (
            <select
              aria-label="通道模板"
              data-testid="style-channel-preset"
              value={cfg.channelPreset ?? 'standard'}
              onChange={(e) => {
                const channelPreset = e.target.value as FibChannelPresetId;
                update({ channelPreset, ratios: [...FIB_CHANNEL_PRESETS[channelPreset]] });
              }}
              className="rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[10px] text-slate-200 focus:border-sky-400 focus:outline-none"
            >
              {(['standard', 'equal'] as FibChannelPresetId[]).map((id) => (
                <option key={id} value={id}>
                  {FIB_CHANNEL_PRESET_LABELS[id]}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => update({ logMode: !cfg.logMode })}
            data-testid="style-fib-log"
            data-active={cfg.logMode ? 'true' : 'false'}
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
              cfg.logMode
                ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-500/60'
                : 'border border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            对数
          </button>

          {isFibRet && (
            <button
              type="button"
              onClick={() => update({ reverse: !cfg.reverse })}
              data-testid="style-fib-reverse"
              data-active={cfg.reverse ? 'true' : 'false'}
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                cfg.reverse
                  ? 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-500/60'
                  : 'border border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              反转
            </button>
          )}

          {isFibCh && (
            <button
              type="button"
              onClick={() => update({ extendLeft: !cfg.extendLeft })}
              data-testid="style-fib-extend-left"
              data-active={cfg.extendLeft ? 'true' : 'false'}
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                cfg.extendLeft
                  ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-500/60'
                  : 'border border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              左延
            </button>
          )}

          <button
            type="button"
            onClick={() => update({ extendRight: !(cfg.extendRight ?? true) })}
            data-testid="style-fib-extend"
            data-active={(cfg.extendRight ?? true) ? 'true' : 'false'}
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
              cfg.extendRight ?? true
                ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-500/60'
                : 'border border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            {isFibCh ? '右延' : '延伸'}
          </button>

          <button
            type="button"
            onClick={() =>
              update({ fillOpacity: (cfg.fillOpacity ?? 0.08) > 0 ? 0 : isFibExt ? 0.06 : 0.08 })
            }
            data-testid="style-fib-fill"
            data-active={(cfg.fillOpacity ?? 0.08) > 0 ? 'true' : 'false'}
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
              (cfg.fillOpacity ?? 0.08) > 0
                ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/50'
                : 'border border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            填充
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenPopover((p) => (p === 'levels' ? null : 'levels'))}
              data-testid="style-fib-levels-btn"
              className="flex items-center gap-0.5 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-slate-500"
            >
              能级
              <ChevronDown className="h-3 w-3 opacity-80" />
            </button>
            {openPopover === 'levels' && (
              <div
                data-testid="style-fib-levels-popover"
                className="absolute top-7 left-0 z-30 grid w-44 grid-cols-3 gap-1 rounded-md border border-slate-700 bg-[#121826] p-2 shadow-2xl"
              >
                {allCandidateRatios.map((r) => {
                  const checked = activeRatios.some((ar) => Math.abs(ar - r) < 1e-4);
                  return (
                    <label
                      key={r}
                      className="flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 font-mono text-[10px] hover:bg-slate-800"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleRatio(r)}
                        className="h-3 w-3 accent-amber-500"
                      />
                      <span className={checked ? 'text-slate-100' : 'text-slate-500'}>
                        {formatRatioLabel(r)}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* Time Zone sequence popover */}
      {isFibTz && (
        <>
          <div className="h-3.5 w-px bg-slate-700/80" />
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenPopover((p) => (p === 'levels' ? null : 'levels'))}
              data-testid="style-tz-seq-btn"
              className="flex items-center gap-0.5 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-slate-500"
            >
              序列
              <ChevronDown className="h-3 w-3 opacity-80" />
            </button>
            {openPopover === 'levels' && (
              <div
                data-testid="style-tz-seq-popover"
                className="absolute top-7 left-0 z-30 grid w-44 grid-cols-4 gap-1 rounded-md border border-slate-700 bg-[#121826] p-2 shadow-2xl"
              >
                {DEFAULT_FIB_TIME_ZONES.map((n) => {
                  const checked = (cfg.timeSequence ?? DEFAULT_FIB_TIME_ZONES).includes(n);
                  return (
                    <label key={n} className="flex cursor-pointer items-center gap-1 font-mono text-[10px]">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleTimeZoneNum(n)}
                        className="h-3 w-3 accent-amber-500"
                      />
                      <span className={checked ? 'text-slate-100' : 'text-slate-500'}>{n}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* FRVP controls */}
      {isFrvp && (
        <>
          <div className="h-3.5 w-px bg-slate-700/80" />
          <label className="flex items-center gap-0.5 text-[10px] text-slate-400">
            档位
            <select
              data-testid="style-frvp-rows"
              value={cfg.rowCount ?? 24}
              onChange={(e) => update({ rowCount: Number(e.target.value) })}
              className="rounded border border-slate-700 bg-slate-900 px-1 py-0.5 font-mono text-[10px] text-slate-200"
            >
              {[12, 24, 36, 48].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            data-testid="style-frvp-extend"
            data-active={cfg.extendRight ? 'true' : 'false'}
            onClick={() => update({ extendRight: !cfg.extendRight })}
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
              cfg.extendRight
                ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-500/60'
                : 'border border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            右延
          </button>
        </>
      )}

      {/* Anchored VWAP controls */}
      {isAvwap && (
        <>
          <div className="h-3.5 w-px bg-slate-700/80" />
          <button
            type="button"
            data-testid="style-avwap-bands"
            data-active={(cfg.showVwapBands ?? true) ? 'true' : 'false'}
            onClick={() => update({ showVwapBands: !(cfg.showVwapBands ?? true) })}
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
              cfg.showVwapBands ?? true
                ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-500/60'
                : 'border border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            ±1σ/2σ
          </button>
        </>
      )}

      {/* Pro Zone Box controls */}
      {isZoneBox && (
        <>
          <div className="h-3.5 w-px bg-slate-700/80" />
          <div className="flex overflow-hidden rounded border border-slate-700">
            <button
              type="button"
              data-testid="style-zone-demand"
              onClick={() =>
                update({
                  zoneSide: 'demand',
                  color: '#10b981',
                  text: !cfg.text || cfg.text === '供应区' ? '需求区' : cfg.text,
                })
              }
              className={`px-1.5 py-0.5 text-[10px] font-semibold ${
                cfg.zoneSide !== 'supply'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              需求
            </button>
            <button
              type="button"
              data-testid="style-zone-supply"
              onClick={() =>
                update({
                  zoneSide: 'supply',
                  color: '#f43f5e',
                  text: !cfg.text || cfg.text === '需求区' ? '供应区' : cfg.text,
                })
              }
              className={`px-1.5 py-0.5 text-[10px] font-semibold ${
                cfg.zoneSide === 'supply'
                  ? 'bg-rose-600 text-white'
                  : 'bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              供应
            </button>
          </div>
          <button
            type="button"
            data-testid="style-zone-midline"
            data-active={(cfg.showMidline ?? true) ? 'true' : 'false'}
            onClick={() => update({ showMidline: !(cfg.showMidline ?? true) })}
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
              cfg.showMidline ?? true
                ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-500/50'
                : 'border border-slate-700 bg-slate-900 text-slate-400'
            }`}
          >
            中轴
          </button>
          <button
            type="button"
            data-testid="style-zone-extend"
            data-active={(cfg.extendRight ?? true) ? 'true' : 'false'}
            onClick={() => update({ extendRight: !(cfg.extendRight ?? true) })}
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
              cfg.extendRight ?? true
                ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-500/60'
                : 'border border-slate-700 bg-slate-900 text-slate-400'
            }`}
          >
            右延
          </button>
          <input
            type="text"
            maxLength={24}
            placeholder="标签"
            data-testid="style-text-input"
            value={textDraft}
            onChange={(e) => {
              setTextDraft(e.target.value);
              update({ text: e.target.value });
            }}
            className="w-20 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />
        </>
      )}

      {/* Horizontal Ray / Text Callout inline text editor */}
      {(isHRay || isCallout) && (
        <>
          <div className="h-3.5 w-px bg-slate-700/80" />
          <input
            type="text"
            maxLength={40}
            placeholder={isCallout ? '输入批注内容…' : '备注 (BOS/止损)…'}
            data-testid="style-text-input"
            value={textDraft}
            onChange={(e) => {
              setTextDraft(e.target.value);
              update({ text: e.target.value });
            }}
            className="w-28 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
        </>
      )}

      {/* Position Plan controls */}
      {isPos && (
        <>
          <div className="h-3.5 w-px bg-slate-700/80" />
          <div className="flex overflow-hidden rounded border border-slate-700">
            <button
              type="button"
              data-testid="style-pos-long"
              onClick={() => update({ side: 'long' })}
              className={`px-1.5 py-0.5 text-[10px] font-semibold transition ${
                cfg.side !== 'short'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              多头
            </button>
            <button
              type="button"
              data-testid="style-pos-short"
              onClick={() => update({ side: 'short' })}
              className={`px-1.5 py-0.5 text-[10px] font-semibold transition ${
                cfg.side === 'short'
                  ? 'bg-rose-600 text-white'
                  : 'bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              空头
            </button>
          </div>
          <label className="flex items-center gap-0.5 text-[10px] text-slate-400">
            资金
            <input
              type="number"
              min={1}
              step={500}
              value={accountDraft}
              data-testid="style-pos-account"
              onChange={(e) => setAccountDraft(e.target.value)}
              onBlur={commitAccount}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitAccount();
              }}
              className="w-14 rounded border border-slate-700 bg-slate-900 px-1 py-0.5 font-mono text-[10px] text-slate-100 focus:border-emerald-400 focus:outline-none"
            />
          </label>
          <label className="flex items-center gap-0.5 text-[10px] text-slate-400">
            风险%
            <input
              type="number"
              min={0.1}
              max={100}
              step={0.5}
              value={riskDraft}
              data-testid="style-pos-risk"
              onChange={(e) => setRiskDraft(e.target.value)}
              onBlur={commitRisk}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRisk();
              }}
              className="w-10 rounded border border-slate-700 bg-slate-900 px-1 py-0.5 font-mono text-[10px] text-slate-100 focus:border-emerald-400 focus:outline-none"
            />
          </label>
          {onEvaluatePlan && (
            <button
              type="button"
              data-testid="style-pos-evaluate-ai"
              onClick={() => onEvaluatePlan(buildPlanEvaluationPrompt(selected))}
              className="flex items-center gap-0.5 rounded bg-indigo-600 px-1.5 py-0.5 text-[10px] font-semibold text-white transition hover:bg-indigo-500"
            >
              <Sparkles className="h-3 w-3" />
              AI 评估
            </button>
          )}
        </>
      )}

      <div className="h-3.5 w-px bg-slate-700/80" />

      {/* Timeframe visibility popover (user drawings) */}
      {!isAiOverlay && (
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenPopover((p) => (p === 'visibility' ? null : 'visibility'))}
            data-testid="style-visibility-btn"
            title={`周期可见性：${describeVisibility(vis)}`}
            className={`flex h-5 items-center gap-0.5 rounded px-1 text-[10px] transition ${
              vis.mode !== 'all'
                ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/50'
                : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
            }`}
          >
            <Eye className="h-3 w-3" />
          </button>
          {openPopover === 'visibility' && (
            <div
              data-testid="style-visibility-popover"
              className="absolute top-7 right-0 z-30 w-48 space-y-1.5 rounded-md border border-slate-700 bg-[#121826] p-2.5 text-[10px] shadow-2xl"
            >
              <div className="font-semibold text-slate-200">周期可见性</div>
              <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
                <input
                  type="radio"
                  name="visMode"
                  data-testid="vis-mode-all"
                  checked={vis.mode === 'all'}
                  onChange={() => setVisMode('all')}
                  className="accent-sky-500"
                />
                全部周期
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
                <input
                  type="radio"
                  name="visMode"
                  data-testid="vis-mode-lower"
                  checked={vis.mode === 'current_and_lower'}
                  onChange={() => setVisMode('current_and_lower')}
                  className="accent-sky-500"
                />
                当前及更小周期 (≤ {currentTf})
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
                <input
                  type="radio"
                  name="visMode"
                  data-testid="vis-mode-custom"
                  checked={vis.mode === 'custom'}
                  onChange={() => setVisMode('custom')}
                  className="accent-sky-500"
                />
                按具体周期勾选
              </label>
              {vis.mode === 'custom' && (
                <div className="grid grid-cols-3 gap-1 pt-1">
                  {TIMEFRAMES.map((tf) => {
                    const checked = (vis.timeframes ?? []).includes(tf);
                    return (
                      <label key={tf} className="flex cursor-pointer items-center gap-1 font-mono">
                        <input
                          type="checkbox"
                          data-testid={`vis-tf-${tf}`}
                          checked={checked}
                          onChange={() => toggleCustomTf(tf)}
                          className="h-3 w-3 accent-sky-500"
                        />
                        <span className={checked ? 'text-sky-200' : 'text-slate-500'}>{tf}</span>
                      </label>
                    );
                  })}
                </div>
              )}
              <div className="border-t border-slate-800 pt-1 text-[9px] text-slate-500">
                隐藏的画线不会丢失，切回对应周期自动恢复。
              </div>
            </div>
          )}
        </div>
      )}

      {/* Price-touch alert popover (user drawings) */}
      {canAlert && (
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenPopover((p) => (p === 'alert' ? null : 'alert'))}
            data-testid="style-alert-btn"
            data-alert-enabled={alertCfg.enabled ? 'true' : 'false'}
            title={alertCfg.enabled ? '触线预警已开启' : '配置实时触线预警'}
            className={`flex h-5 w-5 items-center justify-center rounded transition ${
              alertCfg.enabled
                ? 'bg-amber-500/25 text-amber-300 ring-1 ring-amber-500/60'
                : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
            }`}
          >
            {alertCfg.enabled ? <BellRing className="h-3 w-3" /> : <Bell className="h-3 w-3" />}
          </button>
          {openPopover === 'alert' && (
            <div
              data-testid="style-alert-popover"
              className="absolute top-7 right-0 z-30 w-56 space-y-2 rounded-md border border-slate-700 bg-[#121826] p-2.5 text-[10px] shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-200">实时触线预警</span>
                <label className="flex cursor-pointer items-center gap-1 text-amber-300">
                  <input
                    type="checkbox"
                    data-testid="alert-enabled-toggle"
                    checked={alertCfg.enabled}
                    onChange={(e) => updateAlert({ enabled: e.target.checked })}
                    className="h-3 w-3 accent-amber-500"
                  />
                  启用
                </label>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <label className="space-y-0.5 text-slate-400">
                  <span>穿越方向</span>
                  <select
                    data-testid="alert-condition-select"
                    value={alertCfg.condition}
                    onChange={(e) => updateAlert({ condition: e.target.value as AlertCondition })}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-slate-100"
                  >
                    <option value="cross_either">双向穿越</option>
                    <option value="cross_up">向上突破</option>
                    <option value="cross_down">向下跌破</option>
                  </select>
                </label>
                <label className="space-y-0.5 text-slate-400">
                  <span>触发频次</span>
                  <select
                    data-testid="alert-trigger-mode-select"
                    value={alertCfg.triggerMode}
                    onChange={(e) => updateAlert({ triggerMode: e.target.value as AlertTriggerMode })}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-slate-100"
                  >
                    <option value="once_per_bar">每根K线一次</option>
                    <option value="once">仅触发一次</option>
                  </select>
                </label>
              </div>
              <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
                <input
                  type="checkbox"
                  data-testid="alert-sound-toggle"
                  checked={Boolean(alertCfg.soundEnabled)}
                  onChange={(e) => updateAlert({ soundEnabled: e.target.checked })}
                  className="h-3 w-3 accent-amber-500"
                />
                播放提示音 (Web Audio)
              </label>
              <input
                type="text"
                maxLength={60}
                placeholder="预警备注（可选）"
                data-testid="alert-note-input"
                value={alertNoteDraft}
                onChange={(e) => setAlertNoteDraft(e.target.value)}
                onBlur={() => updateAlert({ note: alertNoteDraft.trim() })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') updateAlert({ note: alertNoteDraft.trim() });
                }}
                className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
            </div>
          )}
        </div>
      )}

      {/* Promote editable AI overlay to persisted user drawing */}
      {isAiOverlay && (
        <button
          type="button"
          onClick={() => getController()?.promoteAiOverlayToUser(selected.id)}
          data-testid="style-promote-to-user"
          title="将此 AI 画线转为我的手绘线并持久化保存"
          className="flex items-center gap-1 rounded border border-sky-500/40 bg-sky-950/50 px-1.5 py-0.5 text-[10px] font-medium text-sky-300 transition hover:bg-sky-900/60"
        >
          <BookmarkPlus className="h-3 w-3" />
          转为我的画线
        </button>
      )}

      {/* Exact Coordinates Editor */}
      <button
        type="button"
        onClick={() => setCoordinatesTargetId(selected.id)}
        data-testid="style-open-coords"
        title="精确坐标编辑（也可双击画线打开）"
        className="flex h-5 w-5 items-center justify-center rounded text-slate-400 transition hover:bg-slate-800 hover:text-sky-300"
      >
        <Crosshair className="h-3 w-3" />
      </button>

      {/* Clone (user drawings only) */}
      {!isAiOverlay && (
        <button
          type="button"
          onClick={() => getController()?.cloneOverlay(selected.id)}
          data-testid="style-clone"
          title="克隆画线 (Ctrl+D 或 Ctrl+拖拽)"
          className="flex h-5 w-5 items-center justify-center rounded text-slate-400 transition hover:bg-slate-800 hover:text-emerald-300"
        >
          <Copy className="h-3 w-3" />
        </button>
      )}

      {/* Lock / Unlock */}
      <button
        type="button"
        onClick={() => update({ locked: !selected.locked })}
        data-testid="style-toggle-lock"
        title={selected.locked ? '解锁画线' : '锁定画线'}
        className={`flex h-5 w-5 items-center justify-center rounded transition ${
          selected.locked
            ? 'bg-amber-500/25 text-amber-300'
            : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
        }`}
      >
        {selected.locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
      </button>

      {/* Delete */}
      <button
        type="button"
        disabled={selected.locked}
        onClick={() => getController()?.deleteSelectedUserOverlay()}
        data-testid="style-delete"
        title={selected.locked ? '画线已锁定，请先解锁后再删除' : '删除画线 (Delete)'}
        className="flex h-5 w-5 items-center justify-center rounded text-slate-400 transition hover:bg-rose-500/20 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-25"
      >
        <Trash2 className="h-3 w-3" />
      </button>
    </div>
  );
}
