import { customBridgeAdapter } from '../adapters/customBridgeAdapter';
import type { UpstreamRelayContext, UpstreamRelayHandle, VolumeMode } from './types';

const POLL_INTERVAL_MS = 1000;

/**
 * Custom local bridge real-time relay (AkShare / Tushare / Python service):
 * - If `customStreamUrl` is set, connects to upstream SSE and forwards normalized ticks.
 * - Otherwise polls `customBaseUrl` about once per second for the latest quote snapshot.
 */
export function startCustomBridgeRelay({ params, signal, emit }: UpstreamRelayContext): UpstreamRelayHandle {
  const sym = params.symbol.trim();
  const streamUrl = params.customStreamUrl?.trim();
  const baseUrl = params.customBaseUrl?.trim();
  const apiKey = params.apiKey?.trim();

  let closed = false;
  let sseAbort: AbortController | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let pollInFlight = false;

  const stopPolling = () => {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  };

  const startPoll = () => {
    if (pollTimer || closed || !baseUrl) return;
    emit({ type: 'status', state: 'fallback_poll', provider: 'custom_http', message: '本地桥接 1s 轮询' });
    const poll = async () => {
      if (closed || pollInFlight) return;
      pollInFlight = true;
      try {
        const snap = await customBridgeAdapter.fetchTicker({
          symbol: sym,
          apiKey,
          customBaseUrl: baseUrl,
          signal,
        });
        if (!closed && Number.isFinite(snap.lastPrice) && snap.lastPrice > 0) {
          emit({
            type: 'tick',
            market: params.market,
            symbol: sym,
            price: snap.lastPrice,
            timestamp: Date.now(),
            volume: 0,
            volumeMode: 'tick_delta',
            ...(snap.priceChangePercent !== null ? { priceChangePercent: snap.priceChangePercent } : {}),
          });
        }
      } catch {
        /* keep polling */
      } finally {
        pollInFlight = false;
      }
    };
    void poll();
    pollTimer = setInterval(() => void poll(), POLL_INTERVAL_MS);
  };

  const connectSse = async () => {
    if (closed || !streamUrl) {
      startPoll();
      return;
    }
    let url: URL;
    try {
      url = new URL(streamUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('invalid protocol');
    } catch {
      startPoll();
      return;
    }
    url.searchParams.set('symbol', sym);
    url.searchParams.set('interval', params.timeframe);
    url.searchParams.set('market', params.market);

    const ac = new AbortController();
    sseAbort = ac;
    const headers: Record<string, string> = { Accept: 'text/event-stream' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    try {
      const res = await fetch(url.toString(), {
        headers,
        cache: 'no-store',
        signal: AbortSignal.any([signal, ac.signal]),
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      emit({ type: 'status', state: 'connected', provider: 'custom_sse' });

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (!closed && !ac.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          try {
            const obj = JSON.parse(payload) as Record<string, unknown>;
            if (obj.type === 'tick' || obj.type === 'status' || obj.type === 'heartbeat') {
              emit(obj as unknown as Parameters<typeof emit>[0]);
            } else if (typeof obj.price === 'number' && Number.isFinite(obj.price)) {
              const mode =
                obj.volumeMode === 'bar_replace' || obj.volumeMode === 'day_cumulative'
                  ? (obj.volumeMode as VolumeMode)
                  : 'tick_delta';
              emit({
                type: 'tick',
                market: params.market,
                symbol: sym,
                price: obj.price,
                timestamp: typeof obj.timestamp === 'number' ? obj.timestamp : Date.now(),
                volume: typeof obj.volume === 'number' ? obj.volume : 0,
                volumeMode: mode,
                ...(typeof obj.barOpen === 'number' ? { barOpen: obj.barOpen } : {}),
                ...(typeof obj.barHigh === 'number' ? { barHigh: obj.barHigh } : {}),
                ...(typeof obj.barLow === 'number' ? { barLow: obj.barLow } : {}),
                ...(typeof obj.barTimestamp === 'number' ? { barTimestamp: obj.barTimestamp } : {}),
              });
            }
          } catch {
            /* ignore malformed line */
          }
        }
      }
    } catch {
      if (!closed && !ac.signal.aborted) startPoll();
    }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    sseAbort?.abort();
    sseAbort = null;
    stopPolling();
  };

  signal.addEventListener('abort', close, { once: true });
  void connectSse();

  return { close };
}
