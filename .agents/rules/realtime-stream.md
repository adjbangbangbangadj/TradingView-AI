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
  - **Alpaca Markets WS** (when `provider === 'alpaca'`): Connect via proxy-aware `wsFactory.ts` to `wss://stream.data.alpaca.markets/v2/{feed}` (`feed` defaults to `'iex'`), complete `connected -> auth -> subscribe(trades)` handshake, and emit `volumeMode: 'tick_delta'`. **CRITICAL**: Listen to `request.signal` `abort` and immediately close the old WS (Alpaca free Basic tier allows only 1 concurrent WS connection). Redact both Key and Secret in every error/status message.
  - **Finnhub Free WS** (when `provider` is `eastmoney_us` / `polygon` / `yahoo` and user configured a Finnhub Key): Connect `wss://ws.finnhub.io?token=...` strictly server-side (key stripped from all error logs) and emit `volumeMode: 'tick_delta'`.
  - **Eastmoney US SSE (`eastmoney_us` default when no Finnhub/Alpaca WS)**: Relay `push2.eastmoney.com/api/qt/stock/sse` using dynamically resolved `secid` (`105.`/`106.`/`107.`), dynamically scaling `f43` by `10 ** f59` (e.g. `f59 = 3` → `/ 1000`, NEVER hardcoded `/ 100`), emitting `volumeMode: 'day_cumulative'`. On SSE drop/block, degrade to 2s single-quote snapshot polling during US trading hours.
  - Outside US trading hours: emit `status: 'market_closed'` and pause upstream polling (keep historical chart intact).
- **A-Shares (`cn_a_share`)**:
  - Primary: Server-side relay to **Eastmoney live SSE** (`push2.eastmoney.com/api/qt/stock/sse`) with explicit browser-like headers (`Referer`, `User-Agent`), emitting `volumeMode: 'day_cumulative'`.
  - Fallback: If SSE drops or blocks, degrade to lightweight single-quote snapshot polling every 2s during CN trading hours (`09:15–11:30`, `13:00–15:00` Asia/Shanghai, Mon–Fri).
  - Outside trading hours: emit `status: 'market_closed'` and pause upstream polling (keep historical chart intact).

## 3. Deterministic `LiveCandleAggregator` (Frontend Pure Module)
Implement `src/lib/market/liveAggregator.ts` as a pure, thoroughly unit-tested TypeScript module:
- **Exact Timestamp Alignment**: Compute `bucketTs` to match the exact timestamp convention produced by each market's historical adapter (`binanceAdapter.ts`, `eastmoneyUsAdapter.ts`, `alpacaAdapter.ts`, `yahooAdapter.ts`, `eastmoneyAdapter.ts`, `commodityAdapter.ts`, `indexFuturesAdapter.ts`) across all 9 timeframes (`1m`, `2m`, `3m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1d`):
  - Crypto / Commodity / Index Futures intraday: UTC interval alignment; daily matches each adapter's convention.
  - US Stocks: normalize `eastmoney_us` intraday `Asia/Shanghai` bar-close timestamps to canonical **NY/UTC open-time** buckets (matching `alpaca` and `yahoo`) so switching US providers or receiving `tick_delta` / `day_cumulative` ticks never creates duplicate offset candles across all 9 timeframes (including DST transitions and resampled `2m`/`3m`/`4h`).
  - A-Shares (`Asia/Shanghai`, UTC+8): Respect `09:30–11:30` & `13:00–15:00` session buckets for `1m`/`2m`/`3m`/`5m`/`15m`/`30m`/`1h` and daily date alignment for `1d` so live ticks merge into the last historical candle instead of creating a duplicate offset candle.
- **Three-Mode Volume Semantics**:
  - `bar_replace`: replace current bar OHLCV directly from exchange kline message.
  - `tick_delta`: update `high = max`, `low = min`, `close = price`, `volume += delta`.
  - `day_cumulative`: track `lastDayCumulativeVolume` baseline so `delta = max(0, currentDayVol - prevDayVol)` is added cleanly to the active intraday/daily bar without blowing up volume.
- **Zero-Flicker KLineChart v10 Updates**: Feed synthesized single bars through `klinecharts v10.1.1` `DataLoader.subscribeBar` callback (inspect `node_modules/klinecharts/dist/index.d.ts` to confirm). NEVER re-initialize the chart, reset user zoom, or wipe `ai_overlay` / `user_overlay` on live ticks.
- **AI Context Freshness**: Sync the live unclosed bar back into `marketStore` (throttled to ~1s for React state / indicator recalculation, while chart canvas ticks update immediately) so clicking "分析当前盘面" always feeds the latest live price and updated EMA/RSI/ATR into `contextSerializer.ts`.

## 4. Low-Latency Optimization Rules (Mandatory)
- **Domestic Direct Proxy Bypass**: All `*.eastmoney.com` endpoints (including `push2`, `push2his`, `searchapi`, and `push2delay` mirrors), `*.gtimg.cn`, `*.sinajs.cn`, and loopback hosts MUST bypass `HTTPS_PROXY`/`HTTP_PROXY` by default (honor `NO_PROXY`/`no_proxy` and require explicit `EASTMONEY_USE_PROXY=1` opt-in to proxy domestic sources).
- **Crypto Fast Venue Selection (Happy Eyeballs + TTL Memory)**: Maintain a 10-minute TTL memory of the fastest healthy venue between **Binance** and **OKX**. On cold start or cache expiry, race both venues concurrently (first valid tick wins) and immediately fail over + refresh memory if the active venue errors or stalls.
- **Upstream WS Reuse & Strict Resource Release**:
  - Pool & reuse persistent upstream WS connections for **Binance** and **OKX** on the server; switch symbols/timeframes via `UNSUBSCRIBE` + `SUBSCRIBE` frames with per-subscription reference counting and idle timeout auto-close.
  - **Alpaca Free Tier**: Strictly preserve single-connection semantics with immediate `abort` close (NEVER pool multiple symbols/connections concurrently to avoid `406 connection limit exceeded`).
- **Zero-Buffering SSE Response Headers**: Both `/api/market/stream` and `/api/chat` MUST send `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`.
- **Frontend Parallel Boot & Render Decoupling**:
  - Launch `/api/market/klines` and `/api/market/stream` **in parallel** on symbol/timeframe switch; buffer early arriving ticks in memory until historical candles settle, then deterministically merge buffered ticks into the trailing bar.
  - Batch KLineChart canvas updates via `requestAnimationFrame` (~16ms coalescing), decoupled from React sidebar state updates and Web Worker custom-indicator recomputation (kept at ~900–1000ms throttle). Never run synchronous `localStorage` / `JSON.parse` on every raw tick.
- **Lightweight Latency Telemetry**: Track and compactly display/hover live stream frame interval & RTT (ms) alongside `ConnectionIndicator`.
