import { dynamicTool, jsonSchema, type JSONSchema7 } from 'ai';
import { normalizeJsonSchemaObject, type McpConnectionManager } from './connection';
import { toNamespacedToolName } from './naming';
import type { McpServerBundle } from './types';

export interface BuiltMcpToolsResult {
  tools: Record<string, ReturnType<typeof dynamicTool>>;
  count: number;
  serverNamesById: Record<string, string>;
}

/**
 * Convert enabled MCP server bundles & cached tool definitions into Vercel AI SDK `dynamicTool`s:
 * - Every tool is namespaced as `mcp__<serverId>__<toolName>` (<= 64 chars, zero collision with built-in chart tools).
 * - Uses `dynamicTool` so `part.type === 'dynamic-tool'` and `toolCall.dynamic === true` on the client,
 *   preventing the browser `onToolCall` handler from ever mistaking server-executed MCP tools for client tools!
 * - Server-side `execute` runs lazily via `McpConnectionManager` ONLY if the LLM actually invokes that tool.
 */
export function buildMcpToolSet(
  bundles: readonly McpServerBundle[],
  manager: McpConnectionManager,
): BuiltMcpToolsResult {
  const tools: Record<string, ReturnType<typeof dynamicTool>> = {};
  const serverNamesById: Record<string, string> = {};
  const taken = new Set<string>();
  let count = 0;

  for (const bundle of bundles) {
    const { config, tools: defs } = bundle;
    if (!config.enabled) continue;
    serverNamesById[config.id] = config.name;

    for (const def of defs) {
      if (!def.enabled) continue;
      if (count >= 100) break;

      const namespacedName = toNamespacedToolName(config.id, def.name, taken);
      const schemaObj = normalizeJsonSchemaObject(def.inputSchema) as JSONSchema7;
      const descPrefix = `[MCP · ${config.name}]`;
      const description = def.description
        ? `${descPrefix} ${def.description}`
        : `${descPrefix} External MCP tool "${def.name}"`;

      tools[namespacedName] = dynamicTool({
        description,
        inputSchema: jsonSchema(schemaObj),
        execute: async (input) => manager.callTool(config, def.name, input),
      });
      count += 1;
    }
  }

  return { tools, count, serverNamesById };
}
