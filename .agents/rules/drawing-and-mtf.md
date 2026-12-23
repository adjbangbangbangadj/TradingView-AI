---
trigger: model_decision
description: Apply when implementing manual drawing tools, user overlay persistence, user-drawing context serialization, or multi-timeframe (MTF) analysis.
---

# Manual Drawing & Multi-Timeframe (MTF) Analysis Rules

> See also [pro-drawing-fib.md](./pro-drawing-fib.md) for the Phase 1 Professional Drawing & Fibonacci Suite (`fibonacciMath.ts`, `proFibRetracement`, `proFibExtension`, `positionPlan`, `measureBox`, 3-state OHLC magnet snapping, floating style bar, and bidirectional AI drawing tools).

## 1. Manual Drawing Isolation & Persistence
- Verify exact built-in overlay names in `node_modules/klinecharts/dist/index.d.ts` (v10.1.1) before wiring the toolbar.
- Strictly tag all user-drawn overlays with `groupId: 'user_overlay'` (never collide with `groupId: 'ai_overlay'`).
- Provide a compact vertical dark drawing toolbar on the far left of the chart:
  - Tools: Select/Pointer, Horizontal Line, Trend Line (segment/ray), Price Range/Rectangle, Fibonacci Retracement, Magnet Snap toggle, Delete Selected, Clear User Drawings.
- Persist user drawings locally in `localStorage` or `IndexedDB` keyed by `${market}:${symbol}` (strictly client-side SSR-safe), automatically restoring them when switching back to a symbol.

## 2. User Drawings in Chart-to-LLM Context
- Extract active `user_overlay` items in `contextSerializer.ts` into a dedicated `userDrawings` section (separate from `aiDrawings`), including overlay type, anchor coordinates (timestamp + price), and for trendlines, the deterministically projected price at the latest candle timestamp.
- Add a one-click **"点评我的画线"** quick action in the AI sidebar that asks the model to evaluate whether the user's hand-drawn levels/trendlines align with swing structure, volume, and active playbook rules.

## 3. Token-Safe Multi-Timeframe (MTF) Resonance
- Timeframe combo must respect market capabilities:
  - Crypto & US Stocks: `1d` + `4h` + `15m`
  - A-Shares (`cn_a_share`): `1d` + `1h` + `15m` (never request `4h` for A-Shares)
- Concurrently fetch higher/lower timeframe klines via existing `/api/market/klines`.
- Do NOT dump 3 × 150 raw CSV rows into the LLM prompt. Keep raw CSV (≤150 bars) only for the active chart timeframe; for auxiliary timeframes, inject deterministic digests only: trend bias (`偏多 / 偏空 / 震荡` computed from EMA20 vs EMA50 and swing structure), latest `EMA20 / EMA50 / RSI14 / ATR14`, nearest 2 swing highs/lows, and the latest 12 compact candles.
- Surface a compact MTF Resonance Strip in the toolbar/sidebar showing directional alignment across the 3 timeframes, plus a one-click **"多周期共振诊断"** button.
