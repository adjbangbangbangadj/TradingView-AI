---
trigger: model_decision
description: Apply when implementing or modifying the server-side SSE market stream gateway, upstream WS/SSE relays, LiveCandleAggregator, or trading-session scheduling.
---

# Real-Time Market Stream & Live Candle Aggregation Rules

## 1. Unified Server-Side SSE Gateway (`/api/market/stream`)
- Run strictly on Node.js runtime (`export const runtime = 'nodejs'`, `export const dynamic = 'force-dynamic'`).
- **Zero Key Leakage in URLs**: Browser native `EventSource` cannot send custom headers. Use `fetch()` with `ReadableStream` (`POST /api/market/stream` or header-authenticated `GET`) on the client so BYOD keys (e.g., `finnhubApiKey`) are passed strictly via request header (`x-provider-key`) or JSON body — NEVER in URL query parameters, NEVER persisted or logged on the server.
- **Standardized Wire Event**: Normalize every upstream tick/kline into a compact SSE event:
  ```ts
  type MarketStreamEvent =
    | { type: 'status'; state: 'connected' | 'reconnecting' | 'market_closed' | 'fallback_poll'; provider: string; message?: string }
    | { type: 'tick'; market: MarketType; symbol: string; price: number; timestamp: number; volume?: number; volumeMode: 'bar_replace' | 'tick_delta' | 'day_cumulative'; barOpen?: number; barHigh?: number; barLow?: number; barTimestamp?: number }
    | { type: 'heartbeat'; ts: number };
  ```
- **Strict Resource Cleanup (Critical for Finnhub Free Tier)**: Listen to `request.signal` (`abort` event) and immediately close/unsubscribe upstream WebSockets, SSE fetchers, and poll timers when the client disconnects or switches symbols. Send `: ping\n\n` heartbeat every 15s to keep proxies alive.
- **Proxy Awareness**: Support optional server environment proxy (`HTTPS_PROXY` / `HTTP_PROXY`) for upstream Crypto/US WS connections when present.

## 2. Upstream Real-Time Providers
- **Crypto (`crypto`)**:
  - Server-side WS relay supporting both **Binance** (`wss://data-stream.binance.vision/ws/<sym>@kline_<tf>`) and **OKX** (`wss://ws.okx.com:8443/ws/v5/public` `candle` / `tickers` channel), selectable in `DataSourceModal` with automatic failover between them if one fails to connect within 5s.
  - Emits `volumeMode: 'bar_replace'` (direct exchange kline OHLCV alignment).
- **US Stocks (`us_stock`)**:
  - **Finnhub Free WS** (`wss://ws.finnhub.io?token=...` established strictly server-side, key stripped from all error logs): subscribes to real-time `trade` events (`volumeMode: 'tick_delta'`).
  - If no `finnhubApiKey` is configured (or WS disconnects), gracefully degrade to session-aware lightweight quote polling (e.g. every 3–5s during US regular/extended hours) without spamming errors.
- **A-Shares (`cn_a_share`)**:
  - Primary: Server-side relay to **Eastmoney live SSE** (`push2.eastmoney.com/api/qt/stock/sse`) with explicit browser-like headers (`Referer`, `User-Agent`), emitting `volumeMode: 'day_cumulative'`.
  - Fallback: If SSE drops or blocks, degrade to lightweight single-quote snapshot polling every 2s during CN trading hours (`09:15–11:30`, `13:00–15:00` Asia/Shanghai, Mon–Fri).
  - Outside trading hours: emit `status: 'market_closed'` and pause upstream polling (keep historical chart intact).

## 3. Deterministic `LiveCandleAggregator` (Frontend Pure Module)
Implement `src/lib/market/liveAggregator.ts` as a pure, thoroughly unit-tested TypeScript module:
- **Exact Timestamp Alignment**: Compute `bucketTs` to match the exact timestamp convention produced by each market's historical adapter (`binanceAdapter.ts`, `yahooAdapter.ts`, `eastmoneyAdapter.ts`):
  - Crypto: UTC interval alignment (`15m`, `1h`, `4h`, `1d`).
  - A-Shares (`Asia/Shanghai`, UTC+8): Respect `09:30–11:30` & `13:00–15:00` session buckets for `15m` / `1h` and daily date alignment for `1d` so live ticks merge into the last historical candle instead of creating a duplicate offset candle.
- **Three-Mode Volume Semantics**:
  - `bar_replace`: replace current bar OHLCV directly from exchange kline message.
  - `tick_delta`: update `high = max`, `low = min`, `close = price`, `volume += delta`.
  - `day_cumulative`: track `lastDayCumulativeVolume` baseline so `delta = max(0, currentDayVol - prevDayVol)` is added cleanly to the active intraday/daily bar without blowing up volume.
- **Zero-Flicker KLineChart v10 Updates**: Feed synthesized single bars through `klinecharts v10.1.1` `DataLoader.subscribeBar` callback (inspect `node_modules/klinecharts/dist/index.d.ts` to confirm). NEVER re-initialize the chart, reset user zoom, or wipe `ai_overlay` / `user_overlay` on live ticks.
- **AI Context Freshness**: Sync the live unclosed bar back into `marketStore` (throttled to ~1s for React state / indicator recalculation, while chart canvas ticks update immediately) so clicking "分析当前盘面" always feeds the latest live price and updated EMA/RSI/ATR into `contextSerializer.ts`.
