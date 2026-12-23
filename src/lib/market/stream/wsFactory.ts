import { Agent, ProxyAgent, WebSocket as UndiciWebSocket } from 'undici';

export interface ServerWebSocketLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: string, listener: (ev: { data?: unknown; message?: string }) => void): void;
}

const DOMESTIC_DIRECT_SUFFIXES = [
  'eastmoney.com',
  'gtimg.cn',
  'sinajs.cn',
  'sina.com.cn',
] as const;

let cachedProxyUrl: string | undefined;
let cachedAgent: ProxyAgent | null = null;
let cachedDirectAgent: Agent | null = null;

function parseHostname(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isLoopbackUrl(rawUrl: string): boolean {
  const h = parseHostname(rawUrl);
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

export function isDomesticDirectHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!h) return false;
  return DOMESTIC_DIRECT_SUFFIXES.some((suffix) => h === suffix || h.endsWith(`.${suffix}`));
}

/**
 * Standard NO_PROXY matcher supporting `*`, exact host, `.example.com`, and `example.com` suffixes.
 */
export function matchesNoProxy(hostname: string, noProxyEnv?: string): boolean {
  const raw = (noProxyEnv ?? '').trim();
  if (!raw) return false;
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return false;

  const entries = raw.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  for (const entry of entries) {
    if (entry === '*') return true;
    const stripped = entry.replace(/:\d+$/, '');
    if (stripped.startsWith('.')) {
      const suffix = stripped.slice(1);
      if (host === suffix || host.endsWith(stripped)) return true;
    } else if (host === stripped || host.endsWith(`.${stripped}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Decide whether a target URL must bypass HTTPS_PROXY / HTTP_PROXY:
 * 1. Loopback addresses always bypass.
 * 2. Domestic CN market hosts (eastmoney.com / gtimg.cn / sinajs.cn) bypass by default
 *    unless user explicitly sets `EASTMONEY_USE_PROXY=1`.
 * 3. Standard `NO_PROXY` / `no_proxy` rules are always honored.
 */
export function shouldBypassProxy(
  targetUrl: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const host = parseHostname(targetUrl);
  if (!host) return false;
  if (host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]') {
    return true;
  }
  if (isDomesticDirectHost(host) && env.EASTMONEY_USE_PROXY !== '1') {
    return true;
  }
  const noProxy = env.NO_PROXY || env.no_proxy;
  if (matchesNoProxy(host, noProxy)) {
    return true;
  }
  return false;
}

export function getServerProxyAgent(targetUrl: string): ProxyAgent | undefined {
  if (shouldBypassProxy(targetUrl)) return undefined;
  const proxyUrl = (
    process.env.HTTPS_PROXY ||
    process.env.HTTP_PROXY ||
    process.env.https_proxy ||
    process.env.http_proxy
  )?.trim();
  if (!proxyUrl) return undefined;
  if (cachedProxyUrl !== proxyUrl) {
    cachedProxyUrl = proxyUrl;
    cachedAgent = new ProxyAgent(proxyUrl);
  }
  return cachedAgent ?? undefined;
}

/**
 * Shared direct HTTP(S) keep-alive Agent bypassing any global HTTPS_PROXY / HTTP_PROXY env.
 */
export function getDirectHttpDispatcher(): Agent {
  if (!cachedDirectAgent) {
    cachedDirectAgent = new Agent({
      keepAliveTimeout: 30_000,
      keepAliveMaxTimeout: 60_000,
      connect: { timeout: 3_000 },
    });
  }
  return cachedDirectAgent;
}

/**
 * Create a server-side WebSocket using undici with automatic HTTPS_PROXY/HTTP_PROXY
 * AND domestic-direct / NO_PROXY bypass support.
 */
export function createServerWebSocket(url: string, headers?: Record<string, string>): ServerWebSocketLike {
  const dispatcher = getServerProxyAgent(url);
  const options: Record<string, unknown> = {};
  if (dispatcher) options.dispatcher = dispatcher;
  if (headers) options.headers = headers;

  const ws =
    Object.keys(options).length > 0
      ? new UndiciWebSocket(url, options as ConstructorParameters<typeof UndiciWebSocket>[1])
      : new UndiciWebSocket(url);

  return ws as unknown as ServerWebSocketLike;
}
