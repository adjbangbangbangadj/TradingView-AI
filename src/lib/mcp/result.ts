export const MCP_MAX_RESULT_CHARS = 8_000;
export const MCP_TRUNCATED_MARKER = '\n...[truncated]';
export const MCP_PREVIEW_CHARS = 300;

export interface FormattedMcpResult {
  ok: boolean;
  text: string;
  preview: string;
  truncated: boolean;
}

/**
 * Normalize an MCP `CallToolResult` into a safe, context-window-bounded text payload:
 * - Merges text & text-resource parts
 * - Replaces binary image/audio blobs with compact placeholders (`[image omitted]`)
 * - Enforces a strict `8,000` character ceiling with an explicit `...[truncated]` marker
 */
export function formatMcpCallResult(raw: unknown): FormattedMcpResult {
  if (!raw || typeof raw !== 'object') {
    const fallback = String(raw ?? '');
    return truncatePayload(true, fallback);
  }

  const obj = raw as {
    isError?: boolean;
    content?: unknown[];
    structuredContent?: unknown;
    toolResult?: unknown;
  };

  const ok = obj.isError !== true;
  const segments: string[] = [];

  if (Array.isArray(obj.content)) {
    for (const item of obj.content) {
      if (!item || typeof item !== 'object') continue;
      const part = item as Record<string, unknown>;
      if (part.type === 'text' && typeof part.text === 'string') {
        segments.push(part.text);
      } else if (part.type === 'image') {
        const mime = typeof part.mimeType === 'string' ? ` (${part.mimeType})` : '';
        segments.push(`[image omitted${mime}]`);
      } else if (part.type === 'audio') {
        const mime = typeof part.mimeType === 'string' ? ` (${part.mimeType})` : '';
        segments.push(`[audio omitted${mime}]`);
      } else if (part.type === 'resource' && part.resource && typeof part.resource === 'object') {
        const res = part.resource as Record<string, unknown>;
        if (typeof res.text === 'string') {
          segments.push(res.text);
        } else {
          const uri = typeof res.uri === 'string' ? res.uri : 'binary';
          segments.push(`[binary resource omitted: ${uri}]`);
        }
      } else if (part.type === 'resource_link') {
        const uri = typeof part.uri === 'string' ? part.uri : '';
        const name = typeof part.name === 'string' ? part.name : 'resource';
        segments.push(`[resource link: ${name} ${uri}]`.trim());
      }
    }
  }

  if (segments.length === 0) {
    if (obj.structuredContent !== undefined) {
      segments.push(JSON.stringify(obj.structuredContent));
    } else if (obj.toolResult !== undefined) {
      segments.push(
        typeof obj.toolResult === 'string'
          ? obj.toolResult
          : JSON.stringify(obj.toolResult),
      );
    }
  }

  const joined = segments.join('\n').trim() || (ok ? '(empty MCP result)' : '(MCP tool error)');
  return truncatePayload(ok, joined);
}

function truncatePayload(ok: boolean, fullText: string): FormattedMcpResult {
  let text = fullText;
  let truncated = false;
  if (text.length > MCP_MAX_RESULT_CHARS) {
    text = text.slice(0, MCP_MAX_RESULT_CHARS) + MCP_TRUNCATED_MARKER;
    truncated = true;
  }
  const preview =
    text.length > MCP_PREVIEW_CHARS ? `${text.slice(0, MCP_PREVIEW_CHARS)}…` : text;
  return { ok, text, preview, truncated };
}
