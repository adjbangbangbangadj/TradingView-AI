import { probeMcpServer } from '@/lib/mcp/connection';
import { validateRemoteMcpUrl, validateStdioRequestSecurity } from '@/lib/mcp/guard';
import { describeMcpError } from '@/lib/mcp/redact';
import { mcpTestRequestSchema } from '@/lib/mcp/schema';
import type { McpTestResponse } from '@/lib/mcp/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json(
      { ok: false, latencyMs: 0, error: '无效的 JSON 请求体', code: 'INVALID_JSON' } satisfies McpTestResponse,
      { status: 400 },
    );
  }

  const parsed = mcpTestRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      {
        ok: false,
        latencyMs: 0,
        code: 'INVALID_CONFIG',
        error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      } satisfies McpTestResponse,
      { status: 400 },
    );
  }

  const { server, blockPrivateHosts } = parsed.data;

  if (server.transport === 'stdio') {
    const guard = validateStdioRequestSecurity(req);
    if (!guard.ok) {
      return Response.json(
        {
          ok: false,
          latencyMs: 0,
          code: guard.code,
          error: guard.message,
        } satisfies McpTestResponse,
        { status: guard.status },
      );
    }
  } else {
    const urlGuard = validateRemoteMcpUrl(server.url, { blockPrivateHosts });
    if (!urlGuard.ok) {
      return Response.json(
        {
          ok: false,
          latencyMs: 0,
          code: urlGuard.code,
          error: urlGuard.message,
        } satisfies McpTestResponse,
        { status: urlGuard.status },
      );
    }
  }

  try {
    const result = await probeMcpServer(server, { signal: req.signal });
    return Response.json(result, { status: result.ok ? 200 : 502 });
  } catch (e) {
    return Response.json(
      {
        ok: false,
        latencyMs: 0,
        code: 'PROBE_FAILED',
        error: describeMcpError(e, [server]),
      } satisfies McpTestResponse,
      { status: 502 },
    );
  }
}
