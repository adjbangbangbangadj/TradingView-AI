import { backoffDelay } from './reconnect';
import type { Candle, ConnStatus, SymbolId, Timeframe } from '../types';

export const DEFAULT_WS_BASE = 'wss://data-stream.binance.vision/ws';
export const WS_CONNECT_TIMEOUT_MS = 5000;
export const POLL_INTERVAL_MS = 5000;

export interface KlineStreamOptions {
  symbol: SymbolId;
  timeframe: Timeframe;
  onCandle: (c: Candle) => void;
  onStatus: (s: ConnStatus) => void;
  wsBase?: string;
  /** Fetch latest N candles (used for polling fallback & gap fill). */
  fetchLatest: (limit: number) => Promise<Candle[]>;
  /** Injection points for tests. */
  WebSocketImpl?: typeof WebSocket;
  connectTimeoutMs?: number;
  pollIntervalMs?: number;
}

/** Parse a Binance `<symbol>@kline_<interval>` WS payload. */
export function parseWsKline(raw: unknown): Candle | null {
  if (!raw || typeof raw !== 'object') return null;
  const k = (raw as { k?: Record<string, unknown> }).k;
  if (!k) return null;
  const c: Candle = {
    timestamp: Number(k.t),
    open: Number(k.o),
    high: Number(k.h),
    low: Number(k.l),
    close: Number(k.c),
    volume: Number(k.v),
  };
  return Object.values(c).every(Number.isFinite) ? c : null;
}

/**
 * Live kline stream:
 *  - WebSocket first; if it fails / times out -> immediately start 5s REST polling fallback
 *  - keeps retrying WS with exponential backoff; when WS opens, polling stops and a gap fill runs
 */
export class KlineStream {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private closed = false;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private lastTs = 0;
  private status: ConnStatus = 'offline';

  constructor(private readonly opts: KlineStreamOptions) {}

  get currentStatus(): ConnStatus {
    return this.status;
  }

  connect(): void {
    this.closed = false;
    this.setStatus('connecting');
    this.openWs();
  }

  close(): void {
    this.closed = true;
    this.clearConnectTimer();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.stopPolling();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
    this.setStatus('offline');
  }

  private setStatus(s: ConnStatus) {
    if (this.status === s) return;
    this.status = s;
    this.opts.onStatus(s);
  }

  private emit(c: Candle) {
    if (c.timestamp < this.lastTs) return;
    this.lastTs = c.timestamp;
    this.opts.onCandle(c);
  }

  private openWs() {
    if (this.closed) return;
    const Impl = this.opts.WebSocketImpl ?? (typeof WebSocket !== 'undefined' ? WebSocket : undefined);
    if (!Impl) {
      this.handleWsFailure();
      return;
    }
    const url = `${this.opts.wsBase ?? DEFAULT_WS_BASE}/${this.opts.symbol.toLowerCase()}@kline_${this.opts.timeframe}`;
    let ws: WebSocket;
    try {
      ws = new Impl(url);
    } catch {
      this.handleWsFailure();
      return;
    }
    this.ws = ws;
    this.connectTimer = setTimeout(() => {
      // Timed out: treat as failure (sandboxed / blocked networks often hang)
      this.dropWs();
      this.handleWsFailure();
    }, this.opts.connectTimeoutMs ?? WS_CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      this.clearConnectTimer();
      this.attempt = 0;
      const wasDegraded = this.pollTimer !== null || this.lastTs > 0;
      this.stopPolling();
      this.setStatus('live');
      if (wasDegraded) void this.gapFill();
    };
    ws.onmessage = (ev: MessageEvent) => {
      try {
        const c = parseWsKline(JSON.parse(String(ev.data)));
        if (c) this.emit(c);
      } catch {
        /* ignore malformed frames */
      }
    };
    ws.onerror = () => {
      /* onclose will follow */
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.clearConnectTimer();
      this.ws = null;
      this.handleWsFailure();
    };
  }

  private dropWs() {
    if (!this.ws) return;
    const ws = this.ws;
    this.ws = null;
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  }

  private handleWsFailure() {
    if (this.closed) return;
    this.clearConnectTimer();
    this.startPolling();
    const delay = backoffDelay(this.attempt++);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openWs();
    }, delay);
  }

  private startPolling() {
    if (this.pollTimer || this.closed) return;
    this.setStatus('polling');
    void this.pollOnce();
    this.pollTimer = setInterval(() => void this.pollOnce(), this.opts.pollIntervalMs ?? POLL_INTERVAL_MS);
  }

  private stopPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  private async pollOnce() {
    try {
      const candles = await this.opts.fetchLatest(3);
      if (this.closed) return;
      candles.forEach((c) => this.emit(c));
      if (this.status === 'reconnecting') this.setStatus('polling');
    } catch {
      if (!this.closed && this.status !== 'live') this.setStatus('reconnecting');
    }
  }

  private async gapFill() {
    try {
      const candles = await this.opts.fetchLatest(100);
      if (!this.closed) candles.forEach((c) => this.emit(c));
    } catch {
      /* best effort */
    }
  }

  private clearConnectTimer() {
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = null;
  }
}
