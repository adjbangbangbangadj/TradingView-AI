import { mergeTickIntoCandle, type TradeTick } from './liveBarBuilder';
import { backoffDelay } from './reconnect';
import type { Candle, ConnStatus, Timeframe } from '../types';

export type UsWsProvider = 'finnhub' | 'alpaca';

export const FINNHUB_WS_BASE = 'wss://ws.finnhub.io';
export const ALPACA_IEX_WS_URL = 'wss://stream.data.alpaca.markets/v2/iex';

export interface UsStockStreamOptions {
  provider: UsWsProvider;
  symbol: string;
  timeframe: Timeframe;
  apiKey: string;
  apiSecret?: string;
  /** Seed the current candle from chart's loaded historical bars. */
  getSeedCandle: () => Candle | null;
  onCandle: (candle: Candle) => void;
  onStatus: (status: ConnStatus) => void;
  onAuthError?: (message: string) => void;
  /** Optional REST fallback poller when WS cannot connect. */
  fetchLatest?: (limit: number) => Promise<Candle[]>;
  wsUrlOverride?: string;
  WebSocketImpl?: typeof WebSocket;
  connectTimeoutMs?: number;
  pollIntervalMs?: number;
}

/**
 * Parse Finnhub WS payload:
 * { type: "trade", data: [{ s: "AAPL", p: 195.2, t: 1700000000123, v: 50 }, ...] }
 */
export function parseFinnhubTrades(raw: unknown, symbol: string): TradeTick[] {
  if (!raw || typeof raw !== 'object') return [];
  const msg = raw as { type?: string; data?: Array<{ s?: string; p?: number; t?: number; v?: number }> };
  if (msg.type !== 'trade' || !Array.isArray(msg.data)) return [];
  const target = symbol.toUpperCase();
  const out: TradeTick[] = [];
  for (const d of msg.data) {
    if (d.s?.toUpperCase() !== target) continue;
    if (typeof d.p === 'number' && Number.isFinite(d.p) && typeof d.t === 'number' && Number.isFinite(d.t)) {
      out.push({
        price: d.p,
        volume: typeof d.v === 'number' && Number.isFinite(d.v) ? d.v : 0,
        timestamp: d.t,
      });
    }
  }
  return out;
}

/**
 * Parse Alpaca IEX WS payload (array of frames):
 * - [{ T: "success", msg: "authenticated" }]
 * - [{ T: "error", code: 402, msg: "auth failed" }]
 * - [{ T: "t", S: "AAPL", p: 195.2, s: 100, t: "2026-12-17T15:00:00.123Z" }]
 */
export function parseAlpacaFrames(
  raw: unknown,
  symbol: string,
): { authenticated: boolean; authError?: string; ticks: TradeTick[] } {
  const frames = Array.isArray(raw) ? raw : [raw];
  const target = symbol.toUpperCase();
  let authenticated = false;
  let authError: string | undefined;
  const ticks: TradeTick[] = [];

  for (const f of frames) {
    if (!f || typeof f !== 'object') continue;
    const obj = f as Record<string, unknown>;
    if (obj.T === 'success' && obj.msg === 'authenticated') {
      authenticated = true;
    } else if (obj.T === 'error') {
      const code = obj.code;
      const msg = typeof obj.msg === 'string' ? obj.msg : 'Alpaca WS error';
      if (code === 401 || code === 402 || code === 403 || /auth/i.test(msg)) {
        authError = `Alpaca 实时流鉴权失败：${msg}`;
      }
    } else if (obj.T === 't' && typeof obj.S === 'string' && obj.S.toUpperCase() === target) {
      const price = Number(obj.p);
      const volume = Number(obj.s ?? 0);
      const ts = typeof obj.t === 'string' ? Date.parse(obj.t) : Number(obj.t);
      if (Number.isFinite(price) && price > 0 && Number.isFinite(ts)) {
        ticks.push({ price, volume: Number.isFinite(volume) ? volume : 0, timestamp: ts });
      }
    }
  }
  return { authenticated, authError, ticks };
}

/**
 * Real-time US Stock WebSocket stream (Finnhub / Alpaca IEX) that synthesizes live
 * trade ticks into the active KLineChart candle, with automatic REST polling fallback.
 */
export class UsStockWsStream {
  private ws: WebSocket | null = null;
  private closed = false;
  private attempt = 0;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private activeCandle: Candle | null = null;
  private status: ConnStatus = 'offline';
  private authFailed = false;

  constructor(private readonly opts: UsStockStreamOptions) {}

  connect(): void {
    this.closed = false;
    this.authFailed = false;
    this.activeCandle = this.opts.getSeedCandle();
    this.setStatus('connecting');
    this.openWs();
  }

  close(): void {
    this.closed = true;
    this.clearTimers();
    this.stopPolling();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        if (this.opts.provider === 'finnhub' && ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'unsubscribe', symbol: this.opts.symbol.toUpperCase() }));
        }
      } catch {
        /* ignore */
      }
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

  private applyTicks(ticks: readonly TradeTick[]) {
    if (ticks.length === 0) return;
    if (!this.activeCandle) this.activeCandle = this.opts.getSeedCandle();
    for (const tick of ticks) {
      const merged = mergeTickIntoCandle(this.activeCandle, tick, this.opts.timeframe);
      if (merged) {
        this.activeCandle = merged;
        this.opts.onCandle(merged);
      }
    }
  }

  private openWs() {
    if (this.closed || this.authFailed) return;
    const Impl = this.opts.WebSocketImpl ?? (typeof WebSocket !== 'undefined' ? WebSocket : undefined);
    if (!Impl || !this.opts.apiKey.trim()) {
      this.startFallbackPolling();
      return;
    }

    const sym = this.opts.symbol.toUpperCase();
    const url =
      this.opts.wsUrlOverride ??
      (this.opts.provider === 'finnhub'
        ? `${FINNHUB_WS_BASE}?token=${encodeURIComponent(this.opts.apiKey.trim())}`
        : ALPACA_IEX_WS_URL);

    let ws: WebSocket;
    try {
      ws = new Impl(url);
    } catch {
      this.handleDisconnect();
      return;
    }
    this.ws = ws;

    this.connectTimer = setTimeout(() => {
      this.dropWs();
      this.handleDisconnect();
    }, this.opts.connectTimeoutMs ?? 6000);

    ws.onopen = () => {
      this.clearConnectTimer();
      this.attempt = 0;
      this.stopPolling();

      if (this.opts.provider === 'finnhub') {
        ws.send(JSON.stringify({ type: 'subscribe', symbol: sym }));
        this.setStatus('live');
      } else {
        ws.send(
          JSON.stringify({
            action: 'auth',
            key: this.opts.apiKey.trim(),
            secret: (this.opts.apiSecret ?? '').trim(),
          }),
        );
      }
    };

    ws.onmessage = (ev: MessageEvent) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(ev.data));
      } catch {
        return;
      }

      if (this.opts.provider === 'finnhub') {
        this.applyTicks(parseFinnhubTrades(parsed, sym));
      } else {
        const res = parseAlpacaFrames(parsed, sym);
        if (res.authError) {
          this.authFailed = true;
          this.opts.onAuthError?.(res.authError);
          this.dropWs();
          this.setStatus('delayed');
          return;
        }
        if (res.authenticated) {
          this.setStatus('live');
          try {
            ws.send(JSON.stringify({ action: 'subscribe', trades: [sym] }));
          } catch {
            /* ignore */
          }
        }
        this.applyTicks(res.ticks);
      }
    };

    ws.onerror = () => {
      /* onclose follows */
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.clearConnectTimer();
      this.ws = null;
      if (!this.authFailed) this.handleDisconnect();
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

  private handleDisconnect() {
    if (this.closed || this.authFailed) return;
    this.clearConnectTimer();
    this.startFallbackPolling();
    const delay = backoffDelay(this.attempt++, 1500, 30_000);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openWs();
    }, delay);
  }

  private startFallbackPolling() {
    if (this.pollTimer || this.closed) return;
    this.setStatus(this.opts.fetchLatest ? 'polling' : 'delayed');
    if (!this.opts.fetchLatest) return;
    this.pollTimer = setInterval(() => {
      void this.opts
        .fetchLatest?.(3)
        .then((bars) => {
          if (this.closed) return;
          for (const c of bars) {
            this.activeCandle = c;
            this.opts.onCandle(c);
          }
        })
        .catch(() => {
          /* non-blocking */
        });
    }, this.opts.pollIntervalMs ?? 15_000);
  }

  private stopPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  private clearConnectTimer() {
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = null;
  }

  private clearTimers() {
    this.clearConnectTimer();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }
}
