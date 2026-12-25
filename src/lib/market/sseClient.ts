import { backoffDelay } from './reconnect';
import type { MarketStreamEvent, StreamRequestParams } from './stream/types';

export interface MarketSseClientOptions {
  params: StreamRequestParams;
  onEvent: (event: MarketStreamEvent) => void;
  onConnectionState?: (state: 'connecting' | 'reconnecting' | 'offline') => void;
}

/**
 * Browser-side SSE client backed by `fetch()` + `ReadableStream` (POST /api/market/stream)
 * so BYOD API keys travel strictly in headers (`x-provider-key` / `x-provider-secret`),
 * NEVER in URL query strings. Handles automatic exponential backoff reconnect & clean abort.
 */
export class MarketSseClient {
  private closed = false;
  private abortCtrl: AbortController | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;

  constructor(private readonly opts: MarketSseClientOptions) {}

  connect(): void {
    this.closed = false;
    this.opts.onConnectionState?.('connecting');
    void this.openStream();
  }

  close(): void {
    this.closed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.abortCtrl?.abort();
    this.abortCtrl = null;
    this.opts.onConnectionState?.('offline');
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    this.opts.onConnectionState?.('reconnecting');
    const delay = backoffDelay(this.attempt++, 350, 15_000);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.openStream();
    }, delay);
  }

  private async openStream(): Promise<void> {
    if (this.closed) return;
    this.abortCtrl?.abort();
    const ac = new AbortController();
    this.abortCtrl = ac;

    const { apiKey, apiSecret, realtimeApiKey, ...bodyPayload } = this.opts.params;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };
    if (apiKey?.trim()) headers['x-provider-key'] = apiKey.trim();
    if (apiSecret?.trim()) headers['x-provider-secret'] = apiSecret.trim();
    if (realtimeApiKey?.trim()) headers['x-realtime-key'] = realtimeApiKey.trim();
    if (bodyPayload.feed) headers['x-provider-feed'] = bodyPayload.feed;

    try {
      const res = await fetch('/api/market/stream', {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
        cache: 'no-store',
        signal: ac.signal,
      });

      if (!res.ok || !res.body) {
        throw new Error(`Stream HTTP ${res.status}`);
      }

      this.attempt = 0;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!this.closed && !ac.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;
          let event: MarketStreamEvent;
          try {
            event = JSON.parse(jsonStr) as MarketStreamEvent;
          } catch {
            /* ignore malformed JSON line */
            continue;
          }
          if (this.closed || ac.signal.aborted) return;
          if (event.type === 'tick' && event.market === 'mt5' && event.barTimestamp) {
            this.opts.params.lastBarTime = event.barTimestamp;
          }
          try {
            this.opts.onEvent(event);
          } catch (err) {
            console.error(
              `[MarketSseClient] onEvent callback threw (event.type=${String(event.type)}):`,
              err,
            );
          }
        }
      }
    } catch {
      /* fall through to reconnect if not explicitly closed */
    } finally {
      if (!this.closed && !ac.signal.aborted) {
        this.scheduleReconnect();
      }
    }
  }
}
