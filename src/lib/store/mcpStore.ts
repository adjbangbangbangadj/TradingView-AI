'use client';

import { create } from 'zustand';
import type { McpServerBundle, McpServerConfig, McpToolDef } from '../mcp/types';

export const MCP_STORAGE_KEY = 'ai-chart-studio:mcp-servers:v1';

export interface StoredMcpServer extends McpServerBundle {
  lastLatencyMs?: number;
  lastError?: string | null;
  serverInfo?: { name: string; version: string };
  updatedAt: number;
}

interface PersistedMcpPayload {
  servers: StoredMcpServer[];
  blockPrivateHosts?: boolean;
}

function loadPersisted(): PersistedMcpPayload {
  if (typeof window === 'undefined') return { servers: [], blockPrivateHosts: false };
  try {
    const raw = window.localStorage.getItem(MCP_STORAGE_KEY);
    if (!raw) return { servers: [], blockPrivateHosts: false };
    const parsed = JSON.parse(raw) as Partial<PersistedMcpPayload> | StoredMcpServer[];
    if (Array.isArray(parsed)) {
      return { servers: parsed, blockPrivateHosts: false };
    }
    return {
      servers: Array.isArray(parsed?.servers) ? parsed.servers : [],
      blockPrivateHosts: Boolean(parsed?.blockPrivateHosts),
    };
  } catch {
    return { servers: [], blockPrivateHosts: false };
  }
}

function savePersisted(payload: PersistedMcpPayload): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MCP_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore localStorage quota failures
  }
}

interface McpStoreState {
  hydrated: boolean;
  localMcpEnabled: boolean;
  appMode: 'web' | 'desktop';
  blockPrivateHosts: boolean;
  servers: StoredMcpServer[];
  hydrate: () => Promise<void>;
  setBlockPrivateHosts: (block: boolean) => void;
  upsertServer: (config: McpServerConfig, tools?: McpToolDef[]) => StoredMcpServer;
  setServerEnabled: (id: string, enabled: boolean) => void;
  setToolEnabled: (serverId: string, toolName: string, enabled: boolean) => void;
  applyProbeResult: (
    serverId: string,
    result: {
      ok: boolean;
      latencyMs: number;
      tools?: McpToolDef[];
      serverInfo?: { name: string; version: string };
      error?: string;
    },
  ) => void;
  removeServer: (id: string) => void;
  getActiveBundles: () => McpServerBundle[];
  getActiveToolCount: () => number;
  getServerName: (serverId: string) => string | undefined;
}

export const useMcpStore = create<McpStoreState>((set, get) => ({
  hydrated: false,
  localMcpEnabled: false,
  appMode: 'web',
  blockPrivateHosts: false,
  servers: [],

  hydrate: async () => {
    if (!get().hydrated) {
      const persisted = loadPersisted();
      set({
        hydrated: true,
        servers: persisted.servers,
        blockPrivateHosts: Boolean(persisted.blockPrivateHosts),
      });
    }
    if (typeof window === 'undefined') return;
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as {
          localMcpEnabled?: boolean;
          mode?: 'web' | 'desktop';
        };
        set({
          localMcpEnabled: Boolean(data.localMcpEnabled),
          appMode: data.mode === 'desktop' ? 'desktop' : 'web',
        });
      }
    } catch {
      // Ignore transient health check failure
    }
  },

  setBlockPrivateHosts: (blockPrivateHosts) => {
    set({ blockPrivateHosts });
    savePersisted({ servers: get().servers, blockPrivateHosts });
  },

  upsertServer: (config, tools) => {
    const existing = get().servers.find((s) => s.config.id === config.id);
    const mergedTools = tools ?? existing?.tools ?? [];
    const nextEntry: StoredMcpServer = {
      config,
      tools: mergedTools,
      lastLatencyMs: existing?.lastLatencyMs,
      lastError: existing?.lastError ?? null,
      serverInfo: existing?.serverInfo,
      updatedAt: Date.now(),
    };
    const nextServers = existing
      ? get().servers.map((s) => (s.config.id === config.id ? nextEntry : s))
      : [...get().servers, nextEntry];
    set({ servers: nextServers });
    savePersisted({ servers: nextServers, blockPrivateHosts: get().blockPrivateHosts });
    return nextEntry;
  },

  setServerEnabled: (id, enabled) => {
    const nextServers = get().servers.map((s) =>
      s.config.id === id
        ? { ...s, config: { ...s.config, enabled }, updatedAt: Date.now() }
        : s,
    );
    set({ servers: nextServers });
    savePersisted({ servers: nextServers, blockPrivateHosts: get().blockPrivateHosts });
  },

  setToolEnabled: (serverId, toolName, enabled) => {
    const nextServers = get().servers.map((s) =>
      s.config.id === serverId
        ? {
            ...s,
            tools: s.tools.map((t) => (t.name === toolName ? { ...t, enabled } : t)),
            updatedAt: Date.now(),
          }
        : s,
    );
    set({ servers: nextServers });
    savePersisted({ servers: nextServers, blockPrivateHosts: get().blockPrivateHosts });
  },

  applyProbeResult: (serverId, result) => {
    const nextServers = get().servers.map((s) => {
      if (s.config.id !== serverId) return s;
      if (!result.ok) {
        return {
          ...s,
          lastLatencyMs: result.latencyMs,
          lastError: result.error ?? '连接测试失败',
          updatedAt: Date.now(),
        };
      }
      const prevEnabledByName = new Map(s.tools.map((t) => [t.name, t.enabled]));
      const nextTools = (result.tools ?? []).map((t) => ({
        ...t,
        enabled: prevEnabledByName.get(t.name) ?? true,
      }));
      return {
        ...s,
        tools: nextTools,
        lastLatencyMs: result.latencyMs,
        lastError: null,
        serverInfo: result.serverInfo ?? s.serverInfo,
        updatedAt: Date.now(),
      };
    });
    set({ servers: nextServers });
    savePersisted({ servers: nextServers, blockPrivateHosts: get().blockPrivateHosts });
  },

  removeServer: (id) => {
    const nextServers = get().servers.filter((s) => s.config.id !== id);
    set({ servers: nextServers });
    savePersisted({ servers: nextServers, blockPrivateHosts: get().blockPrivateHosts });
  },

  getActiveBundles: () => {
    const { servers, localMcpEnabled } = get();
    return servers
      .filter((s) => {
        if (!s.config.enabled) return false;
        if (s.config.transport === 'stdio' && !localMcpEnabled) return false;
        return s.tools.some((t) => t.enabled);
      })
      .map((s) => ({
        config: s.config,
        tools: s.tools.filter((t) => t.enabled),
      }));
  },

  getActiveToolCount: () =>
    get()
      .getActiveBundles()
      .reduce((sum, b) => sum + b.tools.length, 0),

  getServerName: (serverId) =>
    get().servers.find((s) => s.config.id === serverId)?.config.name,
}));
