/**
 * Eastmoney push2 host selection for public quote endpoints.
 *
 * `push2.eastmoney.com` and its numbered mirrors are periodically unreachable
 * from some networks (TCP reset / empty response), while another mirror answers
 * normally. Relay code must not get stuck on the first host. A successful host
 * is remembered and tried first next time; on failure the remaining mirrors are
 * attempted before giving up.
 */

import { fetch as undiciFetch } from 'undici';
import { getDirectHttpDispatcher, getServerProxyAgent, shouldBypassProxy } from './wsFactory';

export const EASTMONEY_PUSH2_HOSTS = [
  '82.push2.eastmoney.com',
  '7.push2.eastmoney.com',
  'push2delay.eastmoney.com',
  '33.push2.eastmoney.com',
  '62.push2.eastmoney.com',
  'push2.eastmoney.com',
] as const;

let healthyHost: string | null = null;

export function getEastmoneyPush2Hosts(): string[] {
  if (healthyHost) {
    return [healthyHost, ...EASTMONEY_PUSH2_HOSTS.filter((h) => h !== healthyHost)];
  }
  return [...EASTMONEY_PUSH2_HOSTS];
}

export function noteEastmoneyPush2Host(host: string | null): void {
  healthyHost = host;
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw signal.reason ?? new Error('Request aborted');
}

export interface EastmoneyJsonOptions {
  signal: AbortSignal;
  headers: Record<string, string>;
  /** Per-mirror request timeout. */
  timeoutMs?: number;
  /** Budget for all mirror attempts of this request. */
  totalTimeoutMs?: number;
}

function eastmoneyFetch(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
  // Keep globalThis.fetch spies in unit tests working seamlessly when no real proxy env is set
  const hasProxyEnv = Boolean(
    process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy,
  );
  if (process.env.VITEST && !hasProxyEnv) {
    return fetch(url, { headers, cache: 'no-store', signal });
  }
  const dispatcher = shouldBypassProxy(url)
    ? getDirectHttpDispatcher()
    : getServerProxyAgent(url);
  return undiciFetch(url, {
    headers,
    dispatcher,
    signal,
  }) as unknown as Promise<Response>;
}

export async function fetchEastmoneyPush2Json<T = unknown>(
  pathAndQuery: string,
  opts: EastmoneyJsonOptions,
): Promise<{ data: T; host: string } | null> {
  const timeoutMs = opts.timeoutMs ?? 1200;
  const deadline = Date.now() + (opts.totalTimeoutMs ?? 3000);

  for (const host of getEastmoneyPush2Hosts()) {
    throwIfAborted(opts.signal);
    const remaining = deadline - Date.now();
    if (remaining <= 100) break;
    try {
      const res = await eastmoneyFetch(
        `https://${host}${pathAndQuery}`,
        opts.headers,
        AbortSignal.any([opts.signal, AbortSignal.timeout(Math.min(timeoutMs, remaining))]),
      );
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        continue;
      }
      const data = (await res.json()) as T;
      noteEastmoneyPush2Host(host);
      return { data, host };
    } catch {
      throwIfAborted(opts.signal);
      // Try the next mirror within this request's total budget.
    }
  }

  noteEastmoneyPush2Host(null);
  return null;
}

export interface EastmoneyStreamOptions {
  signal: AbortSignal;
  headers: Record<string, string>;
  /** Time to wait for response headers from one mirror before trying the next. */
  connectTimeoutMs?: number;
}

/**
 * Open an Eastmoney SSE stream, trying mirrors until one returns a readable body.
 * The per-mirror timer is cleared after headers arrive, so the streaming body is
 * only aborted by the caller's signal.
 */
export async function openEastmoneyPush2Stream(
  pathAndQuery: string,
  opts: EastmoneyStreamOptions,
): Promise<{ res: Response; host: string } | null> {
  const connectTimeoutMs = opts.connectTimeoutMs ?? 2500;

  for (const host of getEastmoneyPush2Hosts()) {
    if (opts.signal.aborted) return null;
    const connectCtrl = new AbortController();
    const timer = setTimeout(() => connectCtrl.abort(), connectTimeoutMs);
    try {
      const res = await eastmoneyFetch(
        `https://${host}${pathAndQuery}`,
        opts.headers,
        AbortSignal.any([opts.signal, connectCtrl.signal]),
      );
      clearTimeout(timer);
      if (res.ok && res.body) {
        noteEastmoneyPush2Host(host);
        return { res, host };
      }
      await res.body?.cancel().catch(() => {});
    } catch {
      clearTimeout(timer);
      if (opts.signal.aborted) return null;
    }
  }

  noteEastmoneyPush2Host(null);
  return null;
}
