---
trigger: model_decision
description: Apply when implementing or modifying multi-market data adapters (Crypto, US Stocks, A-Shares), symbol search, or BYOD data source settings.
---

# Multi-Market BYOD Adapter Rules

## 1. Unified Market Instrument & Adapter Contract
Standardize every instrument as `{ market: 'crypto' | 'us_stock' | 'cn_a_share' | 'commodity' | 'index_futures', symbol: string, displayName?: string, providerId: string }`.
All market adapters must normalize OHLCV output to the exact same `Candle` shape (`timestamp` in ms UTC, `open`, `high`, `low`, `close`, `volume`) and declare capabilities:
- `supportedTimeframes`: full 9-timeframe set `['1m', '2m', '3m', '5m', '15m', '30m', '1h', '4h', '1d']` (if an upstream market does not natively support `2m`/`3m`/`4h`, deterministically resample from `1m` or `1h` in `src/lib/market/aggregate.ts`; A-Shares continue disabling `4h` because each CN trading day is 4 hours).
- `realtimeMode`: `'ws' | 'poll' | 'eod'` — Non-24/7 markets (US Stocks, A-Shares, Precious Metals, Index Futures) MUST NOT show red WebSocket failure alarms when closed; display clear badges (`WS 实时` / `SSE 实时` / `快照轮询` / `休市静默`).

## 2. Built-in & BYOD Providers
All third-party HTTP requests MUST route through Next.js `/api/market/klines` (and `/api/market/ticker`) server proxies to avoid browser CORS errors. All live real-time ticks/klines MUST route through the unified server-side SSE gateway `/api/market/stream` (see `.agents/rules/realtime-stream.md` for stream wire contract, proxy awareness, and `LiveCandleAggregator` rules).
- **Crypto (Binance / OKX)**: Historical REST via Binance `data-api.binance.vision` (with mirror fallbacks; `2m` deterministically resampled from `1m`) and real-time WS relay via `/api/market/stream` supporting **Binance WS** and **OKX WS** with 5s automatic failover.
- **US Stocks**:
  - **Default (Zero-Key · Domestic Direct)**: **东方财富美股 (`eastmoney_us`)** — domestic direct access with zero API Key:
    - Implement `src/lib/market/eastmoneyUsSecid.ts`: built-in high-frequency US stock/ETF fast lookup table (`105.` NASDAQ / `106.` NYSE / `107.` AMEX/ETF) + server-side `searchapi.eastmoney.com` query on miss (normalizing `.` to `_` for symbols like `BRK.B` → `106.BRK_B`) + fallback `105.` → `106.` → `107.` probe, cached in a bounded server memory Map with TTL.
    - Timeframes: native `1m(klt=1)`, `5m(5)`, `15m(15)`, `30m(30)`, `1h(60)`, `1d(101)` (forward-adjusted `fqt=1`); `2m` / `3m` deterministically resampled from `1m` (fetching amplified bar count); `4h` deterministically resampled from `1h`.
  - **BYOD Free Real-Time (`alpaca`)**: **Alpaca Markets** — user supplies `alpacaApiKey`, `alpacaApiSecret`, and optional `alpacaFeed: 'iex' | 'sip'` (default `'iex'` for free Basic accounts). Strictly stored in client `localStorage` (SSR-safe) and forwarded via HTTP headers (`x-provider-key`, `x-provider-secret`, `x-provider-feed`) or POST body — NEVER in URL query params, NEVER persisted or logged on the server; all error responses MUST redact both Key and Secret.
    - Historical REST: `https://data.alpaca.markets/v2/stocks/{symbol}/bars` (`APCA-API-KEY-ID` / `APCA-API-SECRET-KEY`, `feed=iex|sip`, `adjustment=split`), natively mapping all 9 timeframes (`1Min`/`2Min`/`3Min`/`5Min`/`15Min`/`30Min`/`1Hour`/`4Hour`/`1Day`), proxy-aware via `undici`.
  - **BYOD Optional Providers**: **Finnhub** (real-time WS key), **Polygon.io** Aggregates API, and **Yahoo Finance (`yahoo`)** retained as an optional proxy-user fallback.
  - **Provider Priority & UI (`DataSourceModal.tsx`)**: Clearly list `东方财富美股（默认 · 免 Key 国内直连）`, `Alpaca Markets（免费 Key · 历史 + 实时 IEX WS）`, `Polygon.io（BYOD）`, `Yahoo Finance（需代理备用）`, plus optional Finnhub real-time WS key and one-click **"测试连接"** for Alpaca validating Key + Secret + Feed permissions.
- **A-Shares (CN Equities)**:
  - Default (Zero-Key): Server proxy to public A-share kline API (Eastmoney `push2his.eastmoney.com`, forward-adjusted `fqt=1`, supporting 6-digit codes with automatic `1.` SH / `0.` SZ/BJ prefix mapping; `2m`/`3m` resampled from `1m`, `4h` disabled) + real-time relay to Eastmoney live SSE (`push2.eastmoney.com/api/qt/stock/sse`) with 2s single-quote fallback during trading hours and quiet `market_closed` status outside trading hours.
  - BYOD (Custom Local Bridge): Allow configuring a custom local HTTP endpoint (e.g. `http://127.0.0.1:8000/klines` for user's own AkShare/Tushare/Python service, with optional SSE stream endpoint) following a documented JSON contract, with a **"Test Data Source"** button in settings.
- **Precious Metals (`commodity`) & Stock Index Futures (`index_futures`)**:
  - Default (Zero-Key): Eastmoney international/futures klines + Sina CFFEX continuous klines (`IF0`/`IC0`/`IH0`/`IM0`) with Sina real-time quote relays and region-specific trading session scheduling.

## 3. Graceful Degradation & Error Isolation
If an external stock/A-share provider is rate-limited, unreachable, or returns empty data (e.g. invalid ticker), return structured JSON errors (`{ code, message, provider }`) and surface a non-blocking banner in the chart area without crashing `KLineChart`.
