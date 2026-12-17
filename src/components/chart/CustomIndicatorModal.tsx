'use client';

import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Eye,
  EyeOff,
  Play,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useChartController } from './ChartControllerProvider';
import { runAndMountCustomIndicator } from '@/lib/sandbox/runner';
import type { CustomIndicatorDef } from '@/lib/sandbox/types';
import { useCustomIndicatorStore } from '@/lib/store/customIndicatorStore';

interface CustomIndicatorModalProps {
  open: boolean;
  onClose: () => void;
}

export function CustomIndicatorModal({ open, onClose }: CustomIndicatorModalProps) {
  const { getController } = useChartController();
  const indicators = useCustomIndicatorStore((s) => s.indicators);
  const runtime = useCustomIndicatorStore((s) => s.runtime);
  const hydrate = useCustomIndicatorStore((s) => s.hydrate);
  const setEnabled = useCustomIndicatorStore((s) => s.setEnabled);
  const removeIndicator = useCustomIndicatorStore((s) => s.removeIndicator);
  const importSample = useCustomIndicatorStore((s) => s.importSample);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftShortName, setDraftShortName] = useState('');
  const [draftPane, setDraftPane] = useState<'main' | 'sub'>('sub');
  const [draftCode, setDraftCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (open) hydrate();
  }, [open, hydrate]);

  const selected: CustomIndicatorDef | null =
    indicators.find((i) => i.id === selectedId) ?? indicators[0] ?? null;

  useEffect(() => {
    if (!selected) {
      setDraftName('');
      setDraftShortName('');
      setDraftPane('sub');
      setDraftCode('');
      return;
    }
    setSelectedId(selected.id);
    setDraftName(selected.name);
    setDraftShortName(selected.shortName);
    setDraftPane(selected.pane);
    setDraftCode(selected.code);
    setFeedback(null);
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  const handleImportSample = async () => {
    const sample = importSample();
    setSelectedId(sample.id);
    setDraftName(sample.name);
    setDraftShortName(sample.shortName);
    setDraftPane(sample.pane);
    setDraftCode(sample.code);
    const ctl = getController();
    if (!ctl) return;
    setBusy(true);
    setFeedback(null);
    const receipt = await runAndMountCustomIndicator(ctl, sample);
    setBusy(false);
    setFeedback(
      receipt.ok
        ? { ok: true, text: receipt.message ?? '示例指标已挂载' }
        : { ok: false, text: receipt.reason },
    );
  };

  const handleToggle = async (ind: CustomIndicatorDef) => {
    const nextEnabled = !ind.enabled;
    setEnabled(ind.id, nextEnabled);
    const ctl = getController();
    if (!ctl) return;
    if (!nextEnabled) {
      ctl.unmountCustomIndicator(ind.id);
      setFeedback({ ok: true, text: `已隐藏自定义指标「${ind.name}」` });
    } else {
      setBusy(true);
      const receipt = await runAndMountCustomIndicator(ctl, { ...ind, enabled: true });
      setBusy(false);
      setFeedback(
        receipt.ok
          ? { ok: true, text: receipt.message ?? '已重新挂载' }
          : { ok: false, text: receipt.reason },
      );
    }
  };

  const handleRunEdit = async () => {
    if (!selected) return;
    const ctl = getController();
    if (!ctl) {
      setFeedback({ ok: false, text: '图表尚未就绪' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    const receipt = await runAndMountCustomIndicator(ctl, {
      id: selected.id,
      name: draftName.trim() || selected.name,
      shortName: draftShortName.trim() || selected.shortName,
      pane: draftPane,
      figures: selected.figures,
      code: draftCode,
      enabled: true,
    });
    setBusy(false);
    setFeedback(
      receipt.ok
        ? { ok: true, text: receipt.message ?? '校验并挂载成功' }
        : { ok: false, text: receipt.reason },
    );
  };

  const handleDelete = (ind: CustomIndicatorDef) => {
    getController()?.unmountCustomIndicator(ind.id);
    removeIndicator(ind.id);
    if (selectedId === ind.id) setSelectedId(null);
    setFeedback({ ok: true, text: `已删除自定义指标「${ind.name}」` });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      data-testid="custom-indicator-modal"
    >
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-700/90 bg-[#111622] text-slate-200 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              自定义技术指标管理（Web Worker 沙箱）
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleImportSample()}
              disabled={busy}
              data-testid="import-sample-indicator-btn"
              className="flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-xs font-medium text-indigo-200 transition hover:bg-indigo-500/25 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              导入示例指标
            </button>
            <button
              type="button"
              onClick={onClose}
              data-testid="close-custom-indicator-modal"
              className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-12">
          {/* Left indicator list */}
          <div className="flex flex-col border-b border-slate-800 md:col-span-4 md:border-r md:border-b-0">
            <div className="border-b border-slate-800/80 px-3 py-2 text-[11px] font-medium text-slate-400">
              已保存指标 ({indicators.length})
            </div>
            <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
              {indicators.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                  暂无自定义指标。
                  <br />
                  可点击上方「导入示例指标」，或在右侧 AI 对话中用自然语言生成。
                </div>
              ) : (
                indicators.map((ind) => {
                  const meta = runtime[ind.id];
                  const isSel = selected?.id === ind.id;
                  return (
                    <div
                      key={ind.id}
                      data-testid={`custom-ind-row-${ind.id}`}
                      onClick={() => setSelectedId(ind.id)}
                      className={`cursor-pointer rounded-lg border p-2 transition ${
                        isSel
                          ? 'border-indigo-500/60 bg-indigo-500/10'
                          : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-slate-100">
                            {ind.name}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-400">
                            <span className="rounded bg-slate-800 px-1 py-0.2 font-mono">
                              {ind.shortName}
                            </span>
                            <span>{ind.pane === 'main' ? '主图' : '副图'}</span>
                            {meta?.durationMs !== undefined && !meta.error && (
                              <span className="text-emerald-400">{meta.durationMs}ms</span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleToggle(ind);
                            }}
                            data-testid={`toggle-custom-ind-${ind.id}`}
                            title={ind.enabled ? '隐藏指标' : '显示指标'}
                            className={`rounded p-1 transition ${
                              ind.enabled
                                ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                                : 'bg-slate-800 text-slate-500 hover:text-slate-200'
                            }`}
                          >
                            {ind.enabled ? (
                              <Eye className="h-3.5 w-3.5" />
                            ) : (
                              <EyeOff className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDelete(ind);
                            }}
                            data-testid={`delete-custom-ind-${ind.id}`}
                            title="删除指标"
                            className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      {meta?.error && (
                        <div className="mt-1 truncate text-[10px] text-rose-300">{meta.error}</div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right editor */}
          <div className="flex flex-col gap-3 overflow-y-auto p-4 md:col-span-8">
            {selected ? (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">指标名称</label>
                    <input
                      type="text"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">图例简称</label>
                    <input
                      type="text"
                      value={draftShortName}
                      onChange={(e) => setDraftShortName(e.target.value)}
                      className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">挂载窗格</label>
                    <select
                      value={draftPane}
                      onChange={(e) => setDraftPane(e.target.value as 'main' | 'sub')}
                      className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="sub">副图（独立坐标轴）</option>
                      <option value="main">主图（叠加 K 线）</option>
                    </select>
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      沙箱脚本（可用参数：<code className="text-indigo-300">candles</code>,{' '}
                      <code className="text-indigo-300">helpers</code>）
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      figures: {selected.figures.map((f) => `${f.key}(${f.type})`).join(', ')}
                    </span>
                  </div>
                  <textarea
                    value={draftCode}
                    onChange={(e) => setDraftCode(e.target.value)}
                    rows={11}
                    spellCheck={false}
                    className="w-full rounded-md border border-slate-700 bg-slate-950 p-2.5 font-mono text-xs leading-relaxed text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                {feedback && (
                  <div
                    className={`flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs ${
                      feedback.ok
                        ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                        : 'border-rose-500/40 bg-rose-950/40 text-rose-200'
                    }`}
                  >
                    {feedback.ok ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    ) : (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                    )}
                    <span>{feedback.text}</span>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-slate-500">
                    执行隔离于独立 Web Worker（2000ms 超时保护，无法访问网络或 localStorage）
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRunEdit()}
                    disabled={busy}
                    data-testid="run-custom-ind-btn"
                    className="flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {busy ? '沙箱计算中…' : '校验并运行'}
                  </button>
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
                在左侧选择一个自定义指标查看或编辑脚本
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
