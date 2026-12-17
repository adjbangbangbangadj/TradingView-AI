export type McpTransportType = 'streamable_http' | 'sse' | 'stdio';

export const MCP_CLIENT_HEADER = 'x-chart-studio-client';
export const MCP_CLIENT_HEADER_VALUE = '1';

export interface McpServerConfig {
  /** Short lowercase alphanumeric slug (`^[a-z][a-z0-9]{1,11}$`) used in `mcp__<id>__<tool>`. */
  id: string;
  name: string;
  enabled: boolean;
  transport: McpTransportType;
  /** Remote endpoint URL for `streamable_http` / `sse`. */
  url?: string;
  /** Optional custom HTTP headers (e.g. `{ Authorization: 'Bearer ...' }`), stored strictly in localStorage. */
  headers?: Record<string, string>;
  /** Executable command for `stdio` (requires `ENABLE_LOCAL_MCP=true`). */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface McpToolDef {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  enabled: boolean;
}

export interface McpServerBundle {
  config: McpServerConfig;
  tools: McpToolDef[];
}

export interface McpToolReceipt {
  ok: boolean;
  serverId: string;
  serverName: string;
  tool: string;
  text: string;
  preview: string;
  truncated: boolean;
  latencyMs: number;
}

export interface McpTestResponse {
  ok: boolean;
  serverInfo?: { name: string; version: string };
  latencyMs: number;
  tools?: McpToolDef[];
  error?: string;
  code?: string;
}
