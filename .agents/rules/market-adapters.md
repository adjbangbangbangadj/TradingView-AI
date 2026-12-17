---
trigger: model_decision
description: Apply when implementing or modifying multi-market data adapters (Crypto, US Stocks, A-Shares), symbol search, or BYOD data source settings.
---

# Multi-Market BYOD Adapter Rules

## 1. Unified Market Instrument & Adapter Contract
Standardize every instrument as `{ market: 'crypto' | 'us_stock' | 'cn_a_share', symbol: string, displayName?: string, providerId: string }`.
All market adapters must normalize OHLCV output to the exact same `Candle` shape (`timestamp` in ms UTC, `open`, `high`, `low`, `close`, `volume`) and declare capabilities:
- `supportedTimeframes`: e.g. `['15m', '1h', '4h', '1d']` (if an upstream market does not natively support `4h`, aggregate cleanly from `1h` deterministically in TypeScript or disable unavailable intervals in UI).
- `realtimeMode`: `'ws' | 'poll' | 'eod'` — Non-24/7 markets (US Stocks, A-Shares) MUST NOT show red WebSocket failure alarms when closed; display clear badges (`WS 实时` / `轮询刷新` / `延迟/休市行情`).

## 2. Built-in & BYOD Providers
All third-party HTTP requests MUST route through Next.js `/api/market/klines` (and `/api/market/ticker`) server proxies to avoid browser CORS errors.
- **Crypto (Binance)**: Keep existing `data-api.binance.vision` + WS/5s-poll fallback unchanged.
- **US Stocks**:
  - Default (Zero-Key): Yahoo Finance chart endpoint via server proxy (set explicit browser-like `User-Agent`, handle rate-limits gracefully with clear user-facing fallback guidance).
  - BYOD (API Key): **Polygon.io** Aggregates API. User's `polygonApiKey` is stored strictly in client `localStorage` and forwarded via request header (e.g. `x-provider-key`) per request — NEVER persist or log keys on the server.
- **A-Shares (CN Equities)**:
  - Default (Zero-Key): Server proxy to public A-share kline API (e.g. Eastmoney `push2his.eastmoney.com`, supporting 6-digit codes like `600519`, `000001`, `300750` with automatic `1.` SH / `0.` SZ market prefix mapping).
  - BYOD (Custom Local Bridge): Allow configuring a custom local HTTP endpoint (e.g. `http://127.0.0.1:8000/klines` for user's own AkShare/Tushare/Python service) following a documented JSON contract, with a **"Test Data Source"** button in settings.

## 3. Graceful Degradation & Error Isolation
If an external stock/A-share provider is rate-limited, unreachable, or returns empty data (e.g. invalid ticker), return structured JSON errors (`{ code, message, provider }`) and surface a non-blocking banner in the chart area without crashing `KLineChart`.
