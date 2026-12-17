---
trigger: model_decision
description: Apply when implementing AI-generated custom KLineChart indicators, Web Worker sandboxed script execution, local strategy backtesting, or backtest report UI.
---

# Custom Indicators & Sandboxed Local Backtest Rules

## 1. Zero-Leakage Web Worker Sandbox (Security Critical)
- User BYOK API keys and provider tokens live in browser `localStorage`. NEVER execute AI-generated or user-edited JS via unsandboxed `eval()` or `new Function()` on the main thread.
- Run all custom indicator calculations and strategy backtests strictly inside a dedicated **Web Worker** (`typeof window !== 'undefined'` SSR-guarded):
  - Shadow/block network and global escape hatches inside the script scope (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`, `indexedDB`, `caches`, `navigator`, `self`, `globalThis`, `postMessage`).
  - Enforce a hard execution timeout (default `2000ms`): if a script hits an infinite loop or exceeds budget, immediately `worker.terminate()`, recreate a fresh worker, and return a structured timeout error.
  - Pre-inject pure, deterministic helper functions mirroring `src/lib/indicators/` (`sma`, `ema`, `rsi`, `atr`, `highest`, `lowest`, `stdev`, `crossOver`, `crossUnder`) into the sandbox API so AI-generated scripts remain concise and mathematically accurate.

## 2. Real-Time Stream Decoupling & Sync Rules (Critical)
- **Backtest Snapshot Isolation**: `runBacktest` MUST execute as a one-off deterministic computation against an immutable historical snapshot captured at trigger time (up to `500` closed bars for the active market/symbol/timeframe; explicitly exclude or flag the unclosed live bar to prevent repainting). NEVER re-run a backtest automatically when incoming `/api/market/stream` SSE ticks arrive.
- **Custom Indicator Live Sync (Worker-to-Cache Pattern)**: Do NOT run AI script code inside `klinecharts` main-thread `calc()` callbacks. Instead:
  1. Compute indicator series inside the Web Worker into a timestamp-keyed lookup map (`Record<number, Record<string, number | null>>`).
  2. Register the `klinecharts v10.1.1` indicator so its synchronous `calc(kLineDataList)` performs only an `O(1)` pure lookup from that precomputed cache.
  3. When live SSE ticks update the latest candle via `LiveCandleAggregator`, trigger a throttled (~1000ms with trailing flush) Worker recomputation and refresh only the custom indicator cache/pane without resetting zoom or flickering overlays.
- **Overlay Isolation**: Render backtest entry/exit markers strictly under `groupId: 'backtest_overlay'`, fully independent from `user_overlay` and `ai_overlay`, and preserved cleanly across live SSE ticks. Switching market/symbol/timeframe clears `backtest_overlay` and hides stale backtest results for the previous symbol.

## 3. AI Custom Technical Indicators (`createCustomIndicator`)
- Inspect `node_modules/klinecharts/dist/index.d.ts` (v10.1.1) for `registerIndicator`, `createIndicator`, `overrideIndicator`, and `removeIndicator` signatures before coding.
- Expose a typed AI tool `createCustomIndicator({ id, name, shortName, pane: 'main' | 'sub', figures, code })`:
  - Validate script output shape and length in the Worker before mounting on `KLineChart`.
  - Persist user-approved custom indicators in client storage (`localStorage` / `IndexedDB`, SSR-safe) with a clean manager UI (toggle show/hide, view/edit code, re-run, delete).

## 4. Deterministic Local Strategy Backtester (`runBacktest`)
- Expose a typed AI tool `runBacktest({ name, code, initialCapital?: number, feeBps?: number, slippageBps?: number, barLimit?: number })`:
  - Fetch up to `500` historical bars via `/api/market/klines` if currently loaded bars are fewer (gracefully fall back to available bars and report exact tested bar count & date range).
  - Strictly prevent lookahead bias: evaluate signals causally on bar close (`'BUY' | 'SELL' | 'HOLD'`), applying configured commission (`feeBps`, default `10`) and slippage (`slippageBps`, default `5`) on fill.
  - Compute deterministic metrics: `totalReturnPct`, `buyAndHoldPct`, `winRatePct`, `profitFactor`, `avgWinLossRatio`, `maxDrawdownPct`, `totalTrades`, `trades[]`, and `equityCurve[]`.
- UI & Chart Integration:
  - Plot `BUY` / `SELL` markers on `KLineChart` under `groupId: 'backtest_overlay'` with a one-click "清除回测标记" action.
  - Add a collapsible bottom **回测报告面板** showing KPI summary cards, a lightweight pure-SVG equity curve vs. Buy & Hold comparison (zero heavy chart dependencies), and a clickable trade log table that scrolls/centers the chart on the clicked trade timestamp.
