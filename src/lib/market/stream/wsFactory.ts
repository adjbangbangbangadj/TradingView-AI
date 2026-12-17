import { ProxyAgent, WebSocket as UndiciWebSocket } from 'undici';

export interface ServerWebSocketLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: string, listener: (ev: { data?: unknown; message?: string }) => void): void;
}

let cachedProxyUrl: string | undefined;
let cachedAgent: ProxyAgent | null = null;

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const h = new URL(rawUrl).hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1';
  } catch {
    return false;
  }
}

export function getServerProxyAgent(targetUrl: string): ProxyAgent | undefined {
  if (isLoopbackUrl(targetUrl)) return undefined;
  const proxyUrl = (process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy)?.trim();
  if (!proxyUrl) return undefined;
  if (cachedProxyUrl !== proxyUrl) {
    cachedProxyUrl = proxyUrl;
    cachedAgent = new ProxyAgent(proxyUrl);
  }
  return cachedAgent ?? undefined;
}

/**
 * Create a server-side WebSocket using undici with automatic HTTPS_PROXY/HTTP_PROXY support.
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
