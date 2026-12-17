# Project Rules: AI Chart Studio (BYOK)

## 1. Tech Stack & Runtime
- Framework: Next.js (App Router) + React + TypeScript (strict mode) + Tailwind CSS
- Chart Engine: `klinecharts` (MIT) — MUST run strictly client-side (`'use client'`) with proper `init()` / `dispose()` lifecycle to avoid Next.js SSR errors.
- AI Layer: Vercel AI SDK (`ai`, `@ai-sdk/openai-compatible`) supporting custom `baseUrl`, `apiKey`, and `modelId` (compatible with OpenAI, DeepSeek, OpenRouter, Gemini OpenAI-compat, and local Ollama `http://localhost:11434/v1`).
- Market Data (MVP): Binance public REST (historical klines) & WebSocket (live stream) APIs.
- Testing: `vitest` for unit tests; built-in Browser Control for UI/chart visual verification.

## 2. Directory Structure Convention
- `src/app/` — Next.js App Router pages and `/api/chat` streaming proxy route
- `src/components/chart/` — KLineChart wrapper, toolbar, overlay controller
- `src/components/ai/` — Chat sidebar, BYOK settings modal, tool execution badges
- `src/lib/market/` — Binance REST/WS client & reconnect manager
- `src/lib/indicators/` — Deterministic technical indicator & swing-point calculations
- `src/lib/ai/` — Chart context serializer, system prompt presets, tool definitions

## 3. Ironclad Engineering Constraints
1. **No LLM Math**: Never ask the LLM to compute EMA, RSI, ATR, MACD, or swing highs/lows from raw candles. Compute all values deterministically in `src/lib/indicators/` and pass summaries to the model.
2. **CORS-Safe BYOK Proxy**: Store user `baseUrl`, `apiKey`, and `modelId` in client `localStorage` only. Forward them per request to Next.js `/api/chat` route handler to bypass browser CORS restrictions (especially for local Ollama and third-party APIs). NEVER persist or console.log `apiKey` on the server.
3. **Inspect Types First**: Before writing any `klinecharts` overlay or indicator code, read `node_modules/klinecharts` `.d.ts` definitions to confirm exact API signatures for the installed version.
4. **Compact Context**: Compress viewport candles into CSV (`t,o,h,l,c,v`) capped at the latest 150 bars before injecting into the LLM prompt.

## 4. Verification Loop (Required Before Completion)
- Run `npm run typecheck` and `npm test` after every significant change.
- Before marking any UI or chart milestone complete, start the dev server and use Browser Control to verify:
  1. KLineChart renders real-time candles with zero console/hydration errors.
  2. Timeframe switching updates chart data cleanly.
  3. Triggering a chart drawing tool visibly renders the overlay on canvas.
