import { isChartToolName } from '../ai/tools';
import { MCP_SERVER_ID_RE } from './schema';

export const MCP_TOOL_PREFIX = 'mcp__';
export const MAX_TOOL_NAME_LEN = 64;

export function isValidMcpServerId(serverId: string): boolean {
  return MCP_SERVER_ID_RE.test(serverId);
}

/** Deterministic 6-char base36 hash used when truncating long MCP tool names to <= 64 chars. */
function shortHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).padStart(6, '0').slice(0, 6);
}

/** Normalize an arbitrary user label or id into a valid `serverId` (`^[a-z][a-z0-9]{1,11}$`). */
export function normalizeServerId(raw: string, existingIds?: ReadonlySet<string>): string {
  let clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!clean || !/^[a-z]/.test(clean)) {
    clean = `s${clean}`;
  }
  if (clean.length < 2) {
    clean = `${clean}1`;
  }
  clean = clean.slice(0, 10);
  if (!existingIds || !existingIds.has(clean)) return clean;
  for (let n = 2; n <= 99; n++) {
    const suffix = String(n);
    const candidate = `${clean.slice(0, 12 - suffix.length)}${suffix}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `${clean.slice(0, 6)}${shortHash(raw).replace(/[^a-z0-9]/g, '0').slice(0, 5)}`;
}

/**
 * Build a collision-free namespaced AI tool name: `mcp__<serverId>__<sanitizedToolName>`.
 * - Guarantees `<= 64` chars (OpenAI / DeepSeek function name limit)
 * - Guarantees zero collision with built-in browser chart/sandbox tools
 * - Guarantees uniqueness within `taken` (mutates `taken` if a mutable `Set` is passed, or checks ReadonlySet)
 */
export function toNamespacedToolName(
  serverId: string,
  toolName: string,
  taken?: Set<string> | ReadonlySet<string>,
): string {
  if (!isValidMcpServerId(serverId)) {
    throw new Error(
      `Invalid MCP serverId "${serverId}": must match ^[a-z][a-z0-9]{1,11}$`,
    );
  }
  const rawTool = toolName.trim();
  if (!rawTool) {
    throw new Error('MCP toolName cannot be empty');
  }

  let cleanTool = rawTool.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+|_+$/g, '');
  if (!cleanTool) cleanTool = 'tool';

  const prefix = `${MCP_TOOL_PREFIX}${serverId}__`;
  const maxBody = MAX_TOOL_NAME_LEN - prefix.length;

  let candidate: string;
  if (cleanTool.length <= maxBody) {
    candidate = `${prefix}${cleanTool}`;
  } else {
    const hash = shortHash(rawTool);
    const headLen = Math.max(1, maxBody - hash.length - 1);
    candidate = `${prefix}${cleanTool.slice(0, headLen)}_${hash}`;
  }

  if (isChartToolName(candidate)) {
    throw new Error(`Namespaced MCP tool "${candidate}" collides with built-in chart tool`);
  }

  if (taken && taken.has(candidate)) {
    const hash = shortHash(`${rawTool}#dup`);
    for (let i = 2; i <= 999; i++) {
      const suffix = `_${i}`;
      const base =
        candidate.length + suffix.length <= MAX_TOOL_NAME_LEN
          ? candidate
          : `${prefix}${cleanTool.slice(0, Math.max(1, maxBody - hash.length - suffix.length - 1))}_${hash}`;
      const next = `${base}${suffix}`;
      if (!taken.has(next) && !isChartToolName(next)) {
        candidate = next;
        break;
      }
    }
  }

  if (taken && 'add' in taken && typeof taken.add === 'function') {
    (taken as Set<string>).add(candidate);
  }
  return candidate;
}

export function isMcpToolName(name: string): boolean {
  return name.startsWith(MCP_TOOL_PREFIX);
}

/**
 * Parse a namespaced tool name `mcp__<serverId>__<toolPart>` into its components.
 * Returns null if `name` is not a valid namespaced MCP tool name.
 */
export function parseNamespacedToolName(
  name: string,
): { serverId: string; toolName: string } | null {
  if (!name.startsWith(MCP_TOOL_PREFIX)) return null;
  const rest = name.slice(MCP_TOOL_PREFIX.length);
  const sepIdx = rest.indexOf('__');
  if (sepIdx <= 0) return null;
  const serverId = rest.slice(0, sepIdx);
  const toolName = rest.slice(sepIdx + 2);
  if (!isValidMcpServerId(serverId) || !toolName) return null;
  return { serverId, toolName };
}
