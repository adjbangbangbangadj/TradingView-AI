'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Loader2, Plus, Trash2, Wifi, X, XCircle } from 'lucide-react';
import { nanoid } from 'nanoid';
import { PROVIDER_PRESETS, type ModelProfile } from '@/lib/ai/providerPresets';
import { useSettingsStore } from '@/lib/store/settingsStore';

interface PingResult {
  ok: boolean;
  latencyMs: number;
  model?: string;
  reply?: string;
  error?: string;
}

export function ByokSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);
  const setActiveProfileId = useSettingsStore((s) => s.setActiveProfileId);
  const upsertProfile = useSettingsStore((s) => s.upsertProfile);
  const deleteProfile = useSettingsStore((s) => s.deleteProfile);

  const [draft, setDraft] = useState<ModelProfile>(() => {
    const active = profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
    return (
      active ?? {
        id: nanoid(8),
        name: 'Local Ollama',
        baseUrl: 'http://localhost:11434/v1',
        apiKey: '',
        modelId: 'qwen2.5:7b',
        temperature: 0.3,
      }
    );
  });
  const [showKey, setShowKey] = useState(false);
  const [pinging, setPinging] = useState(false);
  const [pingResult, setPingResult] = useState<PingResult | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!open) return;
    const active = profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
    if (active) setDraft(active);
    setPingResult(null);
    setSavedNotice(false);
  }, [open, activeProfileId, profiles]);

  if (!open) return null;

  const selectProfile = (p: ModelProfile) => {
    setDraft(p);
    setActiveProfileId(p.id);
    setPingResult(null);
    setSavedNotice(false);
  };

  const createNew = () => {
    setDraft({
      id: nanoid(8),
      name: '新配置',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      modelId: 'gpt-4o-mini',
      temperature: 0.3,
    });
    setPingResult(null);
    setSavedNotice(false);
  };

  const applyPreset = (key: string) => {
    const preset = PROVIDER_PRESETS.find((p) => p.key === key);
    if (!preset) return;
    setDraft((prev) => ({
      ...prev,
      name: preset.name,
      baseUrl: preset.baseUrl,
      modelId: preset.modelId,
      ...(preset.requiresKey ? {} : { apiKey: '' }),
    }));
    setPingResult(null);
  };

  const saveDraft = () => {
    if (!draft.name.trim() || !draft.baseUrl.trim() || !draft.modelId.trim()) return;
    upsertProfile({
      ...draft,
      name: draft.name.trim(),
      baseUrl: draft.baseUrl.trim(),
      modelId: draft.modelId.trim(),
      apiKey: draft.apiKey?.trim() ?? '',
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const testConnection = async () => {
    setPinging(true);
    setPingResult(null);
    try {
      const res = await fetch('/api/ping', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          profile: {
            baseUrl: draft.baseUrl.trim(),
            apiKey: draft.apiKey?.trim() || undefined,
            modelId: draft.modelId.trim(),
            temperature: draft.temperature,
          },
        }),
      });
      const data = (await res.json()) as PingResult;
      setPingResult(data);
    } catch (e) {
      setPingResult({ ok: false, latencyMs: 0, error: (e as Error).message });
    } finally {
      setPinging(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="BYOK 模型配置"
      data-testid="byok-modal"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-700/80 bg-[#121826] text-slate-200 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">BYOK 模型配置（仅存本地浏览器）</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              API Key 仅保存在本机 localStorage，经由本地 Next.js 路由安全转发，服务端绝不落盘或打印日志。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[200px_1fr]">
          {/* Profile list */}
          <div className="border-b border-slate-800 bg-[#0e131f] p-3 md:border-r md:border-b-0">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                已保存配置
              </span>
              <button
                type="button"
                onClick={createNew}
                className="flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
              >
                <Plus className="h-3 w-3" /> 新建
              </button>
            </div>
            <div className="space-y-1">
              {profiles.map((p) => {
                const selected = p.id === draft.id;
                return (
                  <div
                    key={p.id}
                    className={`group flex items-center justify-between rounded-md px-2.5 py-2 text-xs transition ${
                      selected
                        ? 'bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-500/50'
                        : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => selectProfile(p)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate font-medium">{p.name}</div>
                      <div className="truncate text-[10px] opacity-70">{p.modelId}</div>
                    </button>
                    {profiles.length > 1 && (
                      <button
                        type="button"
                        onClick={() => deleteProfile(p.id)}
                        className="ml-1 rounded p-1 text-slate-500 opacity-0 transition hover:bg-rose-500/20 hover:text-rose-300 group-hover:opacity-100"
                        title="删除配置"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Form */}
          <div className="space-y-4 p-5">
            {/* One-click templates */}
            <div>
              <span className="mb-1.5 block text-[11px] font-medium text-slate-400">一键填入模板</span>
              <div className="flex flex-wrap gap-1.5">
                {PROVIDER_PRESETS.map((preset) => (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => applyPreset(preset.key)}
                    data-testid={`preset-${preset.key}`}
                    className="rounded-md border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-xs text-slate-300 transition hover:border-indigo-500/60 hover:text-indigo-200"
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-xs text-slate-300">配置名称</span>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                  placeholder="例如：DeepSeek 主力"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs text-slate-300">Model ID</span>
                <input
                  type="text"
                  value={draft.modelId}
                  onChange={(e) => setDraft({ ...draft, modelId: e.target.value })}
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                  placeholder="gpt-4o-mini / qwen2.5:7b"
                />
              </label>
            </div>

            <label className="block">
              <span className="mb-1 block text-xs text-slate-300">Base URL（OpenAI 兼容接口）</span>
              <input
                type="url"
                value={draft.baseUrl}
                onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                placeholder="https://api.openai.com/v1"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-xs text-slate-300">
                API Key <span className="text-slate-500">（本地 Ollama 可留空）</span>
              </span>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={draft.apiKey ?? ''}
                  onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                  autoComplete="off"
                  className="w-full rounded-md border border-slate-700 bg-slate-950 py-1.5 pr-9 pl-3 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                  placeholder="sk-..."
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                  aria-label="切换密钥可见性"
                >
                  {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </label>

            <label className="block">
              <div className="mb-1 flex items-center justify-between text-xs text-slate-300">
                <span>Temperature</span>
                <span className="font-mono text-indigo-300">{draft.temperature.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={draft.temperature}
                onChange={(e) => setDraft({ ...draft, temperature: Number(e.target.value) })}
                className="w-full accent-indigo-500"
              />
            </label>

            {/* Test connection result */}
            {pingResult && (
              <div
                data-testid="ping-result"
                className={`flex items-start gap-2 rounded-md border p-2.5 text-xs ${
                  pingResult.ok
                    ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-950/50 text-rose-200'
                }`}
              >
                {pingResult.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                )}
                <div className="min-w-0 flex-1 break-words">
                  {pingResult.ok ? (
                    <span>
                      连接成功 · 延迟 <strong>{pingResult.latencyMs} ms</strong>（{pingResult.model}）
                    </span>
                  ) : (
                    <span>
                      连接失败（{pingResult.latencyMs} ms）：{pingResult.error}
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Footer buttons */}
            <div className="flex items-center justify-between border-t border-slate-800 pt-3">
              <button
                type="button"
                onClick={testConnection}
                disabled={pinging || !draft.baseUrl.trim() || !draft.modelId.trim()}
                data-testid="test-connection-btn"
                className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/60 hover:text-sky-200 disabled:opacity-50"
              >
                {pinging ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wifi className="h-3.5 w-3.5" />}
                测试连接
              </button>

              <div className="flex items-center gap-2">
                {savedNotice && <span className="text-xs text-emerald-400">已保存</span>}
                <button
                  type="button"
                  onClick={saveDraft}
                  className="rounded-md bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500"
                >
                  保存并启用
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
