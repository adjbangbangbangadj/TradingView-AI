import { MCP_CLIENT_HEADER, MCP_CLIENT_HEADER_VALUE } from './types';

export type GuardResult =
  | { ok: true }
  | { ok: false; status: number; code: string; message: string };

export function isLocalMcpEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.ENABLE_LOCAL_MCP === 'true';
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function extractHostname(hostHeader: string): string {
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('[')) {
    const close = trimmed.indexOf(']');
    return close !== -1 ? trimmed.slice(0, close + 1) : trimmed;
  }
  const colonIdx = trimmed.indexOf(':');
  return colonIdx !== -1 ? trimmed.slice(0, colonIdx) : trimmed;
}

export function isPrivateOrLoopbackHost(rawHost: string): boolean {
  const h = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '0.0.0.0' || h === '::1' || h === '::' || h.endsWith('.local')) {
    return true;
  }
  // IPv4 private / loopback / link-local ranges
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  // IPv6 ULA / link-local / IPv4-mapped loopback
  if (
    h.startsWith('fc') ||
    h.startsWith('fd') ||
    h.startsWith('fe80:') ||
    h.startsWith('::ffff:127.') ||
    h.startsWith('::ffff:10.') ||
    h.startsWith('::ffff:192.168.')
  ) {
    return true;
  }
  return false;
}

/**
 * Validate a remote MCP endpoint URL (`streamable_http` / `sse`).
 * Defaults to allowing loopback/LAN (local-first desktop workflow), with an opt-in
 * `blockPrivateHosts` toggle (or `MCP_BLOCK_PRIVATE_HOSTS=true` env) for public deployments.
 */
export function validateRemoteMcpUrl(
  rawUrl: string | undefined,
  opts?: { blockPrivateHosts?: boolean; env?: Record<string, string | undefined> },
): GuardResult {
  if (!rawUrl || !rawUrl.trim()) {
    return { ok: false, status: 400, code: 'INVALID_URL', message: 'MCP 服务器 URL 不能为空' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, status: 400, code: 'INVALID_URL', message: 'MCP 服务器 URL 格式无效' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PROTOCOL',
      message: '远程 MCP 服务器仅支持 http:// 或 https:// 协议',
    };
  }

  const env = opts?.env ?? process.env;
  const shouldBlockPrivate =
    Boolean(opts?.blockPrivateHosts) || env.MCP_BLOCK_PRIVATE_HOSTS === 'true';

  if (shouldBlockPrivate && isPrivateOrLoopbackHost(parsed.hostname)) {
    return {
      ok: false,
      status: 403,
      code: 'PRIVATE_HOST_BLOCKED',
      message: '已开启「屏蔽私网/回环地址」保护，拒绝连接本地或内网 MCP 地址',
    };
  }
  return { ok: true };
}

/**
 * Strict guard for any request carrying a `stdio` local MCP configuration:
 * 1. Requires `ENABLE_LOCAL_MCP === 'true'` (403 STDIO_DISABLED otherwise).
 * 2. Requires custom header `X-Chart-Studio-Client: 1` (forces browser CORS preflight, blocking simple cross-site POSTs).
 * 3. Requires `Host` to be `127.0.0.1` or `localhost` (blocks DNS rebinding).
 * 4. Requires `Origin` (or `Sec-Fetch-Site: same-origin`) matching the loopback `Host`.
 */
export function validateStdioRequestSecurity(
  req: Request,
  env: Record<string, string | undefined> = process.env,
): GuardResult {
  if (!isLocalMcpEnabled(env)) {
    return {
      ok: false,
      status: 403,
      code: 'STDIO_DISABLED',
      message:
        '本地 Stdio MCP 当前处于禁用状态（Web 模式默认关闭，需在 Tauri 桌面端运行或在 .env.local 中显式开启 ENABLE_LOCAL_MCP=true）',
    };
  }

  const clientHeader = req.headers.get(MCP_CLIENT_HEADER)?.trim();
  if (clientHeader !== MCP_CLIENT_HEADER_VALUE) {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_HEADER_MISSING',
      message: `缺少安全校验请求头 ${MCP_CLIENT_HEADER}，已拒绝执行本地 Stdio MCP`,
    };
  }

  const hostHeader = req.headers.get('host')?.trim() ?? '';
  let effectiveHost = hostHeader;
  if (!effectiveHost) {
    try {
      effectiveHost = new URL(req.url).host;
    } catch {
      effectiveHost = '';
    }
  }
  const hostName = extractHostname(effectiveHost);
  if (!LOOPBACK_HOSTS.has(hostName)) {
    return {
      ok: false,
      status: 403,
      code: 'NON_LOOPBACK_HOST',
      message: '本地 Stdio MCP 仅允许通过 localhost / 127.0.0.1 回环地址访问',
    };
  }

  const originHeader = req.headers.get('origin')?.trim();
  const secFetchSite = req.headers.get('sec-fetch-site')?.trim().toLowerCase();

  if (originHeader) {
    let originUrl: URL;
    try {
      originUrl = new URL(originHeader);
    } catch {
      return {
        ok: false,
        status: 403,
        code: 'INVALID_ORIGIN',
        message: '非法的 Origin 请求头，已拒绝本地 Stdio MCP 请求',
      };
    }
    const originHostName = extractHostname(originUrl.host);
    if (!LOOPBACK_HOSTS.has(originHostName) || (effectiveHost && originUrl.host.toLowerCase() !== effectiveHost.toLowerCase())) {
      return {
        ok: false,
        status: 403,
        code: 'CROSS_ORIGIN_BLOCKED',
        message: '跨源请求已被拦截：本地 Stdio MCP 仅允许同源页面调用',
      };
    }
    return { ok: true };
  }

  if (secFetchSite === 'same-origin') {
    return { ok: true };
  }

  return {
    ok: false,
    status: 403,
    code: 'ORIGIN_REQUIRED',
    message: '缺少同源 Origin 标识，已拒绝本地 Stdio MCP 请求',
  };
}
