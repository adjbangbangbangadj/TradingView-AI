import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { describeMcpError } from './redact';
import { formatMcpCallResult } from './result';
import type { McpServerConfig, McpTestResponse, McpToolDef, McpToolReceipt } from './types';

export const DEFAULT_MCP_CONNECT_TIMEOUT_MS = 8_000;
export const DEFAULT_MCP_CALL_TIMEOUT_MS = 15_000;

export type McpTransportFactory = (server: McpServerConfig) => Transport;

const activeStdioPids = new Set<number>();
let exitHookRegistered = false;

function killProcessTreeBestEffort(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 0) return;
  try {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.unref();
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch {
    // Process already exited
  }
}

function ensureProcessExitHook(): void {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.once('exit', () => {
    for (const pid of activeStdioPids) {
      killProcessTreeBestEffort(pid);
    }
    activeStdioPids.clear();
  });
}

export function defaultTransportFactory(server: McpServerConfig): Transport {
  if (server.transport === 'stdio') {
    ensureProcessExitHook();
    return new StdioClientTransport({
      command: server.command!.trim(),
      args: server.args ?? [],
      env: {
        ...getDefaultEnvironment(),
        ...(server.env ?? {}),
      },
      // Never inherit stderr so child processes cannot echo tokens into parent logs
      stderr: 'ignore',
    });
  }

  const endpoint = new URL(server.url!.trim());
  const headers = server.headers && Object.keys(server.headers).length > 0
    ? { ...server.headers }
    : undefined;

  if (server.transport === 'sse') {
    return new SSEClientTransport(endpoint, {
      ...(headers ? { requestInit: { headers } } : {}),
    });
  }

  return new StreamableHTTPClientTransport(endpoint, {
    ...(headers ? { requestInit: { headers } } : {}),
    reconnectionOptions: {
      maxRetries: 0,
      initialReconnectionDelay: 500,
      maxReconnectionDelay: 1000,
      reconnectionDelayGrowFactor: 1,
    },
  });
}

function withHardTimeout<T>(
  work: Promise<T>,
  timeoutMs: number,
  label: string,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(`${label} aborted`));
      return;
    }
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`${label} aborted`));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    signal?.addEventListener('abort', onAbort, { once: true });

    work.then(
      (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

interface ConnectedEntry {
  client: Client;
  transport: Transport;
  stdioPid: number | null;
}

async function safeCloseEntry(entry: ConnectedEntry): Promise<void> {
  if (entry.stdioPid) {
    activeStdioPids.delete(entry.stdioPid);
  }
  try {
    await Promise.race([
      entry.client.close(),
      new Promise<void>((r) => setTimeout(r, 1500)),
    ]);
  } catch {
    // Ignore close errors
  }
  try {
    await Promise.race([
      entry.transport.close(),
      new Promise<void>((r) => setTimeout(r, 1000)),
    ]);
  } catch {
    // Ignore transport close errors
  }
  if (entry.stdioPid) {
    killProcessTreeBestEffort(entry.stdioPid);
  }
}

async function openConnectedEntry(
  server: McpServerConfig,
  connectTimeoutMs: number,
  signal?: AbortSignal,
  transportFactory: McpTransportFactory = defaultTransportFactory,
): Promise<ConnectedEntry> {
  const transport = transportFactory(server);
  const client = new Client(
    { name: 'ai-chart-studio', version: '0.1.0' },
    { capabilities: {} },
  );

  try {
    await withHardTimeout(
      client.connect(transport, { timeout: connectTimeoutMs, signal }),
      connectTimeoutMs,
      `MCP connect (${server.name})`,
      signal,
    );
    const stdioPid =
      transport instanceof StdioClientTransport ? transport.pid : null;
    if (stdioPid) {
      activeStdioPids.add(stdioPid);
    }
    return { client, transport, stdioPid };
  } catch (err) {
    const failedPid =
      transport instanceof StdioClientTransport ? transport.pid : null;
    await safeCloseEntry({ client, transport, stdioPid: failedPid });
    throw err;
  }
}

/**
 * Request-scoped lazy MCP connection manager:
 * - Zero connections opened if the model does not invoke any MCP tool on that turn!
 * - Reuses an already-opened connection if multiple tool calls hit the same server within one request.
 * - Enforces 8s connect timeout & 15s per-tool execution timeout.
 * - Guarantees clean teardown via idempotent `closeAll()`.
 */
export class McpConnectionManager {
  private readonly signal?: AbortSignal;
  private readonly connectTimeoutMs: number;
  private readonly callTimeoutMs: number;
  private readonly transportFactory: McpTransportFactory;
  private readonly pending = new Map<string, Promise<ConnectedEntry>>();
  private readonly active = new Map<string, ConnectedEntry>();
  private closed = false;

  constructor(opts?: {
    signal?: AbortSignal;
    connectTimeoutMs?: number;
    callTimeoutMs?: number;
    transportFactory?: McpTransportFactory;
  }) {
    this.signal = opts?.signal;
    this.connectTimeoutMs = opts?.connectTimeoutMs ?? DEFAULT_MCP_CONNECT_TIMEOUT_MS;
    this.callTimeoutMs = opts?.callTimeoutMs ?? DEFAULT_MCP_CALL_TIMEOUT_MS;
    this.transportFactory = opts?.transportFactory ?? defaultTransportFactory;

    if (this.signal) {
      if (this.signal.aborted) {
        this.closed = true;
      } else {
        this.signal.addEventListener('abort', () => void this.closeAll(), { once: true });
      }
    }
  }

  private async getConnection(server: McpServerConfig): Promise<ConnectedEntry> {
    if (this.closed) {
      throw new Error('MCP connection manager is already closed');
    }
    const existing = this.active.get(server.id);
    if (existing) return existing;

    const inflight = this.pending.get(server.id);
    if (inflight) return inflight;

    const connectPromise = openConnectedEntry(
      server,
      this.connectTimeoutMs,
      this.signal,
      this.transportFactory,
    )
      .then((entry) => {
        this.pending.delete(server.id);
        if (this.closed) {
          void safeCloseEntry(entry);
          throw new Error('MCP connection aborted during startup');
        }
        this.active.set(server.id, entry);
        return entry;
      })
      .catch((err) => {
        this.pending.delete(server.id);
        throw err;
      });

    this.pending.set(server.id, connectPromise);
    return connectPromise;
  }

  /**
   * Execute a single MCP tool call with strict timeouts and secret-redacted error handling.
   * Never throws: returns a structured `McpToolReceipt` so a slow/failing external MCP server
   * never crashes the entire assistant stream.
   */
  async callTool(
    server: McpServerConfig,
    toolName: string,
    args: unknown,
  ): Promise<McpToolReceipt> {
    const startedAt = Date.now();
    try {
      const entry = await this.getConnection(server);
      const safeArgs =
        args && typeof args === 'object' && !Array.isArray(args)
          ? (args as Record<string, unknown>)
          : {};

      const raw = await withHardTimeout(
        entry.client.callTool(
          { name: toolName, arguments: safeArgs },
          undefined,
          { timeout: this.callTimeoutMs, signal: this.signal },
        ),
        this.callTimeoutMs,
        `MCP tool ${server.name}/${toolName}`,
        this.signal,
      );

      const formatted = formatMcpCallResult(raw);
      return {
        ok: formatted.ok,
        serverId: server.id,
        serverName: server.name,
        tool: toolName,
        text: formatted.text,
        preview: formatted.preview,
        truncated: formatted.truncated,
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      const cleanErr = describeMcpError(err, [server]);
      return {
        ok: false,
        serverId: server.id,
        serverName: server.name,
        tool: toolName,
        text: `MCP 工具调用失败 (${server.name} · ${toolName}): ${cleanErr}`,
        preview: cleanErr.slice(0, 300),
        truncated: false,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  async closeAll(): Promise<void> {
    if (this.closed && this.active.size === 0 && this.pending.size === 0) return;
    this.closed = true;

    const entries = [...this.active.values()];
    this.active.clear();

    const inflight = [...this.pending.values()];
    this.pending.clear();

    await Promise.allSettled([
      ...entries.map((e) => safeCloseEntry(e)),
      ...inflight.map((p) => p.then((e) => safeCloseEntry(e), () => undefined)),
    ]);
  }
}

/**
 * Ephemeral connection test & tool discovery for `POST /api/mcp/test`.
 * Always tears down the connection in `finally`.
 */
export async function probeMcpServer(
  server: McpServerConfig,
  opts?: {
    signal?: AbortSignal;
    connectTimeoutMs?: number;
    transportFactory?: McpTransportFactory;
  },
): Promise<McpTestResponse> {
  const startedAt = Date.now();
  const timeoutMs = opts?.connectTimeoutMs ?? DEFAULT_MCP_CONNECT_TIMEOUT_MS;
  let entry: ConnectedEntry | null = null;

  try {
    entry = await openConnectedEntry(
      server,
      timeoutMs,
      opts?.signal,
      opts?.transportFactory ?? defaultTransportFactory,
    );

    const listRes = await withHardTimeout(
      entry.client.listTools(undefined, { timeout: timeoutMs, signal: opts?.signal }),
      timeoutMs,
      `MCP listTools (${server.name})`,
      opts?.signal,
    );

    const info = entry.client.getServerVersion();
    const tools: McpToolDef[] = (listRes.tools ?? []).slice(0, 64).map((t) => ({
      name: t.name,
      ...(t.description ? { description: t.description.slice(0, 2000) } : {}),
      inputSchema: normalizeJsonSchemaObject(t.inputSchema),
      enabled: true,
    }));

    return {
      ok: true,
      ...(info ? { serverInfo: { name: info.name, version: info.version } } : {}),
      latencyMs: Date.now() - startedAt,
      tools,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: describeMcpError(err, [server]),
    };
  } finally {
    if (entry) {
      await safeCloseEntry(entry);
    }
  }
}

export function normalizeJsonSchemaObject(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { type: 'object', properties: {}, additionalProperties: false };
  }
  const obj = { ...(raw as Record<string, unknown>) };
  if (obj.type !== 'object') {
    obj.type = 'object';
  }
  if (!obj.properties || typeof obj.properties !== 'object' || Array.isArray(obj.properties)) {
    obj.properties = {};
  }
  return obj;
}
