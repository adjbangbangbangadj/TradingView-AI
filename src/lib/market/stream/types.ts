import type { MarketType, ProviderId, Timeframe } from '../../types';

export type VolumeMode = 'bar_replace' | 'tick_delta' | 'day_cumulative';

export type StreamStatusState = 'connected' | 'reconnecting' | 'market_closed' | 'fallback_poll';

export interface StatusStreamEvent {
  type: 'status';
  state: StreamStatusState;
  provider: string;
  message?: string;
  /** Handshake / first-frame RTT in ms (lightweight telemetry). */
  rttMs?: number;
  /** True when the upstream WebSocket connection was reused from the server pool. */
  reused?: boolean;
}

export interface TickStreamEvent {
  type: 'tick';
  market: MarketType;
  symbol: string;
  price: number;
  timestamp: number;
  volume?: number;
  volumeMode: VolumeMode;
  barOpen?: number;
  barHigh?: number;
  barLow?: number;
  barTimestamp?: number;
  priceChangePercent?: number;
  /** Optional server-observed RTT / dispatch latency hint in ms. */
  rttMs?: number;
}

export interface HeartbeatStreamEvent {
  type: 'heartbeat';
  ts: number;
}

// Indicative BBO midpoints are for display only. They are not chart ticks.
export interface SpotReferenceEvent {
  type: 'spot_reference';
  symbol: string;
  price: number;
  timestamp: number;
}

export type MarketStreamEvent = StatusStreamEvent | TickStreamEvent | HeartbeatStreamEvent | SpotReferenceEvent;

export interface StreamRequestParams {
  lastBarTime?: number;
  market: MarketType;
  provider: ProviderId;
  symbol: string;
  timeframe: Timeframe;
  apiKey?: string;
  apiSecret?: string;
  /** Optional Finnhub real-time WS key when historical provider is eastmoney_us/polygon/yahoo. */
  realtimeApiKey?: string;
  /** Optional Alpaca feed ('iex' | 'sip'). Defaults to 'iex'. */
  feed?: 'iex' | 'sip';
  customBaseUrl?: string;
  customStreamUrl?: string;
  /** Optional test/override upstream URL (used only for local verification/custom relay). */
  upstreamOverrideUrl?: string;
}

export interface UpstreamRelayContext {
  params: StreamRequestParams;
  signal: AbortSignal;
  emit: (event: MarketStreamEvent) => void;
}

export interface UpstreamRelayHandle {
  close: () => void;
}
