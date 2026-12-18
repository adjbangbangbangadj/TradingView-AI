import { fetch as undiciFetch } from 'undici';
import { getServerProxyAgent } from './stream/wsFactory';

export interface RetryFetchOptions {
  /** Total attempts including the first one. Default 3. */
  attempts?: number;
  /** Per-attempt timeout in ms. Default 6000ms so dead sockets fail fast and retry. */
  timeoutMs?: number;
  /** Optional fallback URLs tried on subsequent attempts after attempt 0. */
  fallbackUrls?: readonly string[];
  /** Caller abort signal. */
  signal?: AbortSignal;
  /** Opt in to HTTPS_PROXY / HTTP_PROXY via undici ProxyAgent (e.g. Alpaca / Yahoo REST). */
  useProxy?: boolean;
}

function isAbortFromCaller(signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted);
}

/**
 * Resilient server-side fetch for external market data APIs:
 * - Short per-attempt timeout so stalled TCP/IPv6 sockets fail fast
 * - Retries transient network errors (ECONNRESET / UND_ERR_CONNECT_TIMEOUT / "fetch failed")
 * - Supports ordered fallback mirror URLs
 */
export async function fetchWithRetry(
  primaryUrl: string,
  init: RequestInit = {},
  opts: RetryFetchOptions = {},
): Promise<Response> {
  const attempts = Math.max(1, opts.attempts ?? 3);
  const timeoutMs = opts.timeoutMs ?? 6000;
  const urls = [primaryUrl, ...(opts.fallbackUrls ?? [])];
  let lastError: unknown;

  for (let i = 0; i < attempts; i++) {
    if (isAbortFromCaller(opts.signal)) {
      throw opts.signal!.reason ?? new Error('Request aborted');
    }

    const url = urls[Math.min(i, urls.length - 1)]!;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = opts.signal
      ? AbortSignal.any([opts.signal, timeoutSignal])
      : timeoutSignal;

    try {
      const dispatcher = opts.useProxy ? getServerProxyAgent(url) : undefined;
      const res = dispatcher
        ? ((await undiciFetch(url, {
            ...(init as Parameters<typeof undiciFetch>[1]),
            dispatcher,
            signal: combinedSignal,
          })) as unknown as Response)
        : await fetch(url, {
            ...init,
            cache: 'no-store',
            signal: combinedSignal,
          });
      // Retry on transient 502/503/504 gateway glitches if we have attempts left
      if ((res.status === 502 || res.status === 503 || res.status === 504) && i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 250 * (i + 1)));
        continue;
      }
      return res;
    } catch (e) {
      lastError = e;
      if (isAbortFromCaller(opts.signal)) throw e;
      if (i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 250 * (i + 1)));
      }
    }
  }

  const err = lastError as { message?: string; cause?: { code?: string; message?: string } };
  const code = err?.cause?.code;
  const detail = code ? `${err?.message ?? 'fetch failed'} (${code})` : (err?.message ?? '网络连接超时');
  throw new Error(`上游行情连接波动：${detail}`);
}
