'use client';

import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Lock,
  Plug,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { normalizeServerId, toNamespacedToolName } from '@/lib/mcp/naming';
import {
  MCP_CLIENT_HEADER,
  MCP_CLIENT_HEADER_VALUE,
  type McpServerConfig,
  type McpTestResponse,
  type McpTransportType,
} from '@/lib/mcp/types';
import { useMcpStore } from '@/lib/store/mcpStore';

interface McpToolboxModalProps {
  open: boolean;
  onClose: () => void;
}

function extractBearerToken(headers?: Record<string, string>): string {
  const auth = headers?.Authorization ?? headers?.authorization ?? '';
  const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return m?.[1] ?? '';
}

function stripAuthHeader(headers?: Record<string, string>): string {
  if (!headers) return '';
  const rest: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== 'authorization') rest[k] = v;
  }
  return Object.keys(rest).length > 0 ? JSON.stringify(rest, null, 2) : '';
}

export function McpToolboxModal({ open, onClose }: McpToolboxModalProps) {
  const servers = useMcpStore((s) => s.servers);
  const localMcpEnabled = useMcpStore((s) => s.localMcpEnabled);
  const blockPrivateHosts = useMcpStore((s) => s.blockPrivateHosts);
  const hydrate = useMcpStore((s) => s.hydrate);
  const setBlockPrivateHosts = useMcpStore((s) => s.setBlockPrivateHosts);
  const upsertServer = useMcpStore((s) => s.upsertServer);
  const setServerEnabled = useMcpStore((s) => s.setServerEnabled);
  const setToolEnabled = useMcpStore((s) => s.setToolEnabled);
  const applyProbeResult = useMcpStore((s) => s.applyProbeResult);
  const removeServer = useMcpStore((s) => s.removeServer);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isCreatingNew, setIsCreatingNew] = useState(false);

  const [draftId, setDraftId] = useState('news');
  const [draftName, setDraftName] = useState('财经新闻 MCP');
  const [draftTransport, setDraftTransport] = useState<McpTransportType>('streamable_http');
  const [draftUrl, setDraftUrl] = useState('http://127.0.0.1:4410/mcp');
  const [draftBearer, setDraftBearer] = useState('');
  const [draftHeadersJson, setDraftHeadersJson] = useState('');
  const [draftCommand, setDraftCommand] = useState('npx');
  const [draftArgs, setDraftArgs] = useState('');
  const [draftEnvJson, setDraftEnvJson] = useState('');

  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (open) {
      void hydrate();
    }
  }, [open, hydrate]);

  const selectedEntry =
    !isCreatingNew
      ? (servers.find((s) => s.config.id === selectedId) ?? servers[0] ?? null)
      : null;

  useEffect(() => {
    if (isCreatingNew) return;
    if (!selectedEntry) {
      const taken = new Set(servers.map((s) => s.config.id));
      setDraftId(normalizeServerId('news', taken));
      setDraftName('财经新闻 MCP');
      setDraftTransport('streamable_http');
      setDraftUrl('http://127.0.0.1:4410/mcp');
      setDraftBearer('');
      setDraftHeadersJson('');
      setDraftCommand('npx');
      setDraftArgs('');
      setDraftEnvJson('');
      return;
    }
    const cfg = selectedEntry.config;
    setSelectedId(cfg.id);
    setDraftId(cfg.id);
    setDraftName(cfg.name);
    setDraftTransport(cfg.transport);
    setDraftUrl(cfg.url ?? '');
    setDraftBearer(extractBearerToken(cfg.headers));
    setDraftHeadersJson(stripAuthHeader(cfg.headers));
    setDraftCommand(cfg.command ?? '');
    setDraftArgs((cfg.args ?? []).join(' '));
    setDraftEnvJson(cfg.env && Object.keys(cfg.env).length > 0 ? JSON.stringify(cfg.env, null, 2) : '');
    setFeedback(null);
  }, [selectedEntry?.config.id, isCreatingNew]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  const startCreateNew = () => {
    const taken = new Set(servers.map((s) => s.config.id));
    setIsCreatingNew(true);
    setSelectedId(null);
    setDraftName('新建 MCP 服务');
    setDraftId(normalizeServerId('mcp', taken));
    setDraftTransport('streamable_http');
    setDraftUrl('http://127.0.0.1:4410/mcp');
    setDraftBearer('');
    setDraftHeadersJson('');
    setDraftCommand('npx');
    setDraftArgs('');
    setDraftEnvJson('');
    setFeedback(null);
  };

  const buildConfigFromDraft = (): { ok: true; config: McpServerConfig } | { ok: false; error: string } => {
    const cleanId = draftId.trim().toLowerCase();
    if (!/^[a-z][a-z0-9]{1,11}$/.test(cleanId)) {
      return {
        ok: false,
        error: '命名空间 ID 需为 2–12 位小写字母或数字，且以字母开头（如 news、macro1）',
      };
    }
    const cleanName = draftName.trim();
    if (!cleanName) {
      return { ok: false, error: '服务名称不能为空' };
    }

    let headers: Record<string, string> | undefined;
    if (draftHeadersJson.trim()) {
      try {
        const parsed = JSON.parse(draftHeadersJson) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return { ok: false, error: '自定义 Headers 必须是 JSON 对象（如 {"X-Api-Key":"..."}）' };
        }
        headers = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          headers[k] = String(v);
        }
      } catch {
        return { ok: false, error: '自定义 Headers JSON 解析失败，请检查格式' };
      }
    }
    if (draftBearer.trim()) {
      headers = { ...(headers ?? {}), Authorization: `Bearer ${draftBearer.trim()}` };
    }

    let env: Record<string, string> | undefined;
    if (draftEnvJson.trim()) {
      try {
        const parsed = JSON.parse(draftEnvJson) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return { ok: false, error: '环境变量 Env 必须是 JSON 对象' };
        }
        env = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          env[k] = String(v);
        }
      } catch {
        return { ok: false, error: '环境变量 Env JSON 解析失败' };
      }
    }

    const existing = servers.find((s) => s.config.id === cleanId);
    const enabled = existing?.config.enabled ?? true;

    if (draftTransport === 'stdio') {
      if (!draftCommand.trim()) {
        return { ok: false, error: '本地 Stdio 服务必须填写启动命令（如 node 或 npx）' };
      }
      const args = draftArgs
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      return {
        ok: true,
        config: {
          id: cleanId,
          name: cleanName,
          enabled,
          transport: 'stdio',
          command: draftCommand.trim(),
          args,
          ...(env ? { env } : {}),
        },
      };
    }

    if (!draftUrl.trim()) {
      return { ok: false, error: '远程 MCP 服务必须填写 URL' };
    }
    return {
      ok: true,
      config: {
        id: cleanId,
        name: cleanName,
        enabled,
        transport: draftTransport,
        url: draftUrl.trim(),
        ...(headers ? { headers } : {}),
      },
    };
  };

  const handleSaveOnly = () => {
    const built = buildConfigFromDraft();
    if (!built.ok) {
      setFeedback({ ok: false, text: built.error });
      return;
    }
    const saved = upsertServer(built.config);
    setIsCreatingNew(false);
    setSelectedId(saved.config.id);
    setFeedback({ ok: true, text: `已保存「${saved.config.name}」（配置仅保存在本地浏览器）` });
  };

  const handleTestAndDiscover = async () => {
    const built = buildConfigFromDraft();
    if (!built.ok) {
      setFeedback({ ok: false, text: built.error });
      return;
    }
    const saved = upsertServer(built.config);
    setIsCreatingNew(false);
    setSelectedId(saved.config.id);

    setTesting(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/mcp/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [MCP_CLIENT_HEADER]: MCP_CLIENT_HEADER_VALUE,
        },
        body: JSON.stringify({
          server: built.config,
          blockPrivateHosts,
        }),
      });
      const data = (await res.json()) as McpTestResponse;
      applyProbeResult(built.config.id, {
        ok: data.ok,
        latencyMs: data.latencyMs ?? 0,
        tools: data.tools,
        serverInfo: data.serverInfo,
        error: data.error,
      });
      if (data.ok) {
        const srvVer = data.serverInfo
          ? ` · ${data.serverInfo.name} v${data.serverInfo.version}`
          : '';
        setFeedback({
          ok: true,
          text: `连接成功 · 延迟 ${data.latencyMs} ms${srvVer} · 发现 ${data.tools?.length ?? 0} 个工具`,
        });
      } else {
        setFeedback({
          ok: false,
          text: data.error ?? `测试失败 (HTTP ${res.status})`,
        });
      }
    } catch (e) {
      setFeedback({
        ok: false,
        text: `请求失败: ${(e as Error).message}`,
      });
    } finally {
      setTesting(false);
    }
  };

  const activeToolsList =
    servers.find((s) => s.config.id === (selectedEntry?.config.id ?? draftId))?.tools ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      data-testid="mcp-toolbox-modal"
    >
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-700/90 bg-[#111622] text-slate-200 shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Plug className="h-4 w-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              MCP 外部工具箱（服务端懒连接 + 图表协同）
            </h2>
            <span
              data-testid="mcp-stdio-status-badge"
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                localMcpEnabled
                  ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                  : 'bg-slate-800 text-slate-400 ring-1 ring-slate-700'
              }`}
            >
              {localMcpEnabled ? '本地 Stdio: 已启用' : '本地 Stdio: Web 默认锁定'}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <label
              className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400 select-none hover:text-slate-200"
              title="公网部署时建议开启，防止通过远程 MCP URL 探测内网地址；本地开发/桌面模式默认关闭以支持 localhost MCP 服务"
            >
              <input
                type="checkbox"
                checked={blockPrivateHosts}
                onChange={(e) => setBlockPrivateHosts(e.target.checked)}
                data-testid="mcp-block-private-toggle"
                className="rounded border-slate-600 bg-slate-900 text-cyan-500"
              />
              屏蔽私网/回环地址
            </label>

            <button
              type="button"
              onClick={startCreateNew}
              data-testid="mcp-add-server-btn"
              className="flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/25"
            >
              <Plus className="h-3.5 w-3.5" />
              新增服务
            </button>
            <button
              type="button"
              onClick={onClose}
              data-testid="close-mcp-modal"
              className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-12">
          {/* Left server list */}
          <div className="flex flex-col border-b border-slate-800 md:col-span-4 md:border-r md:border-b-0">
            <div className="border-b border-slate-800/80 px-3 py-2 text-[11px] font-medium text-slate-400">
              已配置服务器 ({servers.length})
            </div>
            <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
              {servers.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                  暂未挂载外部 MCP 服务。
                  <br />
                  可在右侧填写远程 Streamable HTTP / SSE 地址后点击「测试连接并拉取工具列表」。
                </div>
              ) : (
                servers.map((srv) => {
                  const cfg = srv.config;
                  const isSel = !isCreatingNew && selectedEntry?.config.id === cfg.id;
                  const enabledCount = srv.tools.filter((t) => t.enabled).length;
                  const stdioLocked = cfg.transport === 'stdio' && !localMcpEnabled;
                  return (
                    <div
                      key={cfg.id}
                      data-testid={`mcp-server-row-${cfg.id}`}
                      onClick={() => {
                        setIsCreatingNew(false);
                        setSelectedId(cfg.id);
                      }}
                      className={`cursor-pointer rounded-lg border p-2.5 transition ${
                        isSel
                          ? 'border-cyan-500/60 bg-cyan-500/10'
                          : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-slate-100">
                              {cfg.name}
                            </span>
                            {stdioLocked && (
                              <span title="Web 模式已锁定本地 Stdio"><Lock className="h-3 w-3 shrink-0 text-amber-400" /></span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                            <span className="rounded bg-slate-800 px-1 font-mono text-cyan-300">
                              {cfg.id}
                            </span>
                            <span className="uppercase">{cfg.transport}</span>
                            <span>
                              {enabledCount}/{srv.tools.length} 工具
                            </span>
                            {srv.lastLatencyMs !== undefined && !srv.lastError && (
                              <span className="text-emerald-400">{srv.lastLatencyMs}ms</span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={cfg.enabled}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setServerEnabled(cfg.id, e.target.checked)}
                            data-testid={`mcp-toggle-server-${cfg.id}`}
                            title={cfg.enabled ? '停用该 MCP 服务' : '启用该 MCP 服务'}
                            className="h-3.5 w-3.5 cursor-pointer rounded border-slate-600 bg-slate-900 text-cyan-500"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeServer(cfg.id);
                              if (selectedId === cfg.id) setSelectedId(null);
                            }}
                            data-testid={`mcp-delete-server-${cfg.id}`}
                            title="删除 MCP 服务"
                            className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      {srv.lastError && (
                        <div className="mt-1 truncate text-[10px] text-rose-300">
                          {srv.lastError}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right config + discovered tools */}
          <div className="flex flex-col gap-3 overflow-y-auto p-4 md:col-span-8">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">服务名称</label>
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => {
                    setDraftName(e.target.value);
                    if (isCreatingNew || servers.length === 0) {
                      const taken = new Set(servers.map((s) => s.config.id));
                      setDraftId(normalizeServerId(e.target.value || 'mcp', taken));
                    }
                  }}
                  data-testid="mcp-name-input"
                  placeholder="如：财经快讯 MCP"
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">
                  命名空间 ID (<code className="text-cyan-300">mcp__id__*</code>)
                </label>
                <input
                  type="text"
                  value={draftId}
                  disabled={!isCreatingNew && Boolean(selectedEntry)}
                  onChange={(e) => setDraftId(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''))}
                  data-testid="mcp-id-input"
                  placeholder="如 news"
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-60"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">传输协议</label>
                <select
                  value={draftTransport}
                  onChange={(e) => setDraftTransport(e.target.value as McpTransportType)}
                  data-testid="mcp-transport-select"
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                >
                  <option value="streamable_http">Streamable HTTP (推荐)</option>
                  <option value="sse">SSE (传统远程流)</option>
                  <option value="stdio">本地 Stdio 进程</option>
                </select>
              </div>
            </div>

            {draftTransport === 'stdio' ? (
              <div className="space-y-2.5">
                {!localMcpEnabled && (
                  <div
                    data-testid="mcp-stdio-disabled-banner"
                    className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-950/40 px-2.5 py-2 text-[11px] text-amber-200"
                  >
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>
                      当前为 Web 默认安全模式（<code>ENABLE_LOCAL_MCP</code> 未开启），服务端会以{' '}
                      <code>403 STDIO_DISABLED</code> 拦截本地子进程调用。在 Tauri 桌面端或显式配置{' '}
                      <code>ENABLE_LOCAL_MCP=true</code> 后自动解锁。
                    </span>
                  </div>
                )}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">启动命令 (Command)</label>
                    <input
                      type="text"
                      value={draftCommand}
                      onChange={(e) => setDraftCommand(e.target.value)}
                      data-testid="mcp-command-input"
                      placeholder="node / npx / uvx"
                      className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] text-slate-400">
                      启动参数 (空格分隔)
                    </label>
                    <input
                      type="text"
                      value={draftArgs}
                      onChange={(e) => setDraftArgs(e.target.value)}
                      data-testid="mcp-args-input"
                      placeholder="-y @your-org/finance-mcp-server"
                      className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    环境变量 JSON（可选，仅存本地 localStorage，服务端零落盘）
                  </label>
                  <textarea
                    rows={2}
                    value={draftEnvJson}
                    onChange={(e) => setDraftEnvJson(e.target.value)}
                    data-testid="mcp-env-input"
                    placeholder='{"FINANCE_API_KEY": "..."}'
                    className="w-full rounded-md border border-slate-700 bg-slate-950 p-2 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">
                      MCP Endpoint URL
                    </label>
                    <input
                      type="text"
                      value={draftUrl}
                      onChange={(e) => setDraftUrl(e.target.value)}
                      data-testid="mcp-url-input"
                      placeholder="http://127.0.0.1:4410/mcp"
                      className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">
                      Bearer Token（可选，仅存本地）
                    </label>
                    <input
                      type="password"
                      value={draftBearer}
                      onChange={(e) => setDraftBearer(e.target.value)}
                      data-testid="mcp-bearer-input"
                      placeholder="留空或填写访问令牌"
                      className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    额外请求头 JSON（可选，如 <code>{`{"X-Api-Key":"..."}`}</code>）
                  </label>
                  <textarea
                    rows={2}
                    value={draftHeadersJson}
                    onChange={(e) => setDraftHeadersJson(e.target.value)}
                    data-testid="mcp-headers-input"
                    placeholder=""
                    className="w-full rounded-md border border-slate-700 bg-slate-950 p-2 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {feedback && (
              <div
                data-testid="mcp-test-feedback"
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
                <span className="break-words">{feedback.text}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <span className="text-[11px] text-slate-500">
                超时保护：连接 8s / 单次工具调用 15s / 响应上限 8,000 字符
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveOnly}
                  data-testid="mcp-save-btn"
                  className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
                >
                  仅保存
                </button>
                <button
                  type="button"
                  onClick={() => void handleTestAndDiscover()}
                  disabled={testing}
                  data-testid="mcp-test-btn"
                  className="flex items-center gap-1.5 rounded-md bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-cyan-500 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${testing ? 'animate-spin' : ''}`} />
                  {testing ? '连接探测中…' : '测试连接并拉取工具列表'}
                </button>
              </div>
            </div>

            {/* Discovered tools */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-slate-300">
                <span>已发现工具 ({activeToolsList.length})</span>
                <span className="text-[11px] text-slate-500">可逐个勾选注入给大模型的工具</span>
              </div>
              {activeToolsList.length === 0 ? (
                <div className="rounded-md border border-dashed border-slate-800 p-3 text-center text-xs text-slate-500">
                  点击「测试连接并拉取工具列表」后，此处将列出该 MCP Server 暴露的工具与参数定义
                </div>
              ) : (
                <div
                  className="max-h-48 space-y-1.5 overflow-y-auto pr-1"
                  data-testid="mcp-tools-list"
                >
                  {activeToolsList.map((tool) => {
                    const targetServerId = selectedEntry?.config.id ?? draftId;
                    let namespacedPreview = `mcp__${targetServerId}__${tool.name}`;
                    try {
                      namespacedPreview = toNamespacedToolName(targetServerId, tool.name);
                    } catch {
                      // Keep fallback display string
                    }
                    return (
                      <label
                        key={tool.name}
                        data-testid={`mcp-tool-item-${tool.name}`}
                        className="flex cursor-pointer items-start gap-2.5 rounded-md border border-slate-800 bg-slate-950/70 px-2.5 py-2 transition hover:border-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={tool.enabled}
                          onChange={(e) =>
                            setToolEnabled(targetServerId, tool.name, e.target.checked)
                          }
                          data-testid={`mcp-tool-toggle-${tool.name}`}
                          className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-cyan-500"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold text-slate-100">
                              {tool.name}
                            </span>
                            <span className="rounded bg-slate-800/90 px-1.5 py-0.2 font-mono text-[10px] text-cyan-300">
                              {namespacedPreview}
                            </span>
                          </div>
                          {tool.description && (
                            <div className="mt-0.5 text-[11px] text-slate-400">
                              {tool.description}
                            </div>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
