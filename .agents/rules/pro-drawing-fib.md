---
trigger: model_decision
description: Apply when implementing or modifying Fibonacci calculations, professional KLineChart overlays (proFibRetracement, proFibExtension, positionPlan, measureBox), OHLC magnet snapping, floating drawing toolbar, or AI bidirectional drawing tools.
---

# Professional Drawing & Fibonacci Suite Rules (Phase 1)

## 1. Pure Math Engine (`src/lib/chart/fibonacciMath.ts`)
Keep all math pure, deterministic, and DOM-free so both chart overlays and AI serializers share identical values:
- **Fib Retracement (2-point `P1` ratio=1, `P2` ratio=0; swap `P1`/`P2` when `reverse: true`)**:
  - Linear: `price(r) = P2 + r * (P1 - P2)`
  - Logarithmic (`logMode: true`, requires `P1 > 0 && P2 > 0`; safely fall back to linear otherwise): `price(r) = Math.exp(Math.log(P2) + r * (Math.log(P1) - Math.log(P2)))`
  - Built-in preset templates:
    - `classic`: `[0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618]`
    - `price_action`: `[-0.5, -0.272, 0, 0.5, 0.618, 0.705, 0.786, 1]`
    - `golden_zone`: `[0, 0.5, 0.618, 0.65, 1]`
- **Trend-Based Fib Extension (3-point `A`, `B`, `C`)**:
  - Linear: `price(r) = C + r * (B - A)`
  - Logarithmic (`A > 0 && B > 0 && C > 0`; fall back to linear otherwise): `price(r) = C * Math.pow(B / A, r)`
  - Default ratios: `[0, 0.382, 0.618, 1, 1.272, 1.618, 2.618]`
- **Position Plan (`long` | `short`)**:
  - Inputs: `entry`, `takeProfit`, `stopLoss`, optional `accountSize` (default `10000`) and `riskPct` (default `1`).
  - Outputs: `riskAbs`, `rewardAbs`, `riskPctMove`, `rewardPctMove`, `rrRatio` (`rewardAbs / riskAbs`), `riskAmount`, `suggestedQty` (`riskAmount / riskAbs`), `positionNotional`. Guard against zero/invalid stop distance (`rrRatio = null`).
- **Measure Box**:
  - Inputs: start & end `(dataIndex, timestamp, value)` plus `kLineDataList`.
  - Outputs: `priceDiff`, `priceDiffPct`, `barCount`, `durationMs`, `totalVolume`.

## 2. KLineChart v10.1.1 Rendering & Interaction Rules (Critical)
- **Data-Space-First Projection**: In `proFibRetracement` and `proFibExtension`, NEVER interpolate screen pixel Y linearly between anchors. ALWAYS compute each level's exact price via `fibonacciMath.ts` and project with `yAxis.convertToPixel(levelPrice)` so both linear and logarithmic modes render accurately.
- **Zero-Flicker SSE & Group Isolation**:
  - Manual drawings belong strictly to `groupId: 'user_overlay'`; AI-generated Fib/Position drawings belong strictly to `groupId: 'ai_overlay'`, both fully independent from `backtest_overlay` and preserved cleanly across live `/api/market/stream` SSE ticks.
- **Position Plan 3-Anchor Geometry & Guardrails**:
  - Use 3 coordinated anchors: `points[0]` = Entry (left edge, entry price), `points[1]` = Take Profit (right edge, TP price), `points[2]` = Stop Loss (right edge, SL price, synced horizontally with `points[1]` during drag).
  - Enforce direction invariants during drag (Long: `SL < Entry < TP`; Short: `TP < Entry < SL`) so users cannot invert the box into NaN/negative R:R.
  - Render translucent green profit zone + red risk zone + crisp entry line + on-canvas badge showing `多头/空头 | R:R 1:X.XX | 止损 -X.XX% | 目标 +X.XX%` (plus suggested qty when risk sizing is enabled).
- **OHLC Magnet Snapping**:
  - Provide a 3-state magnet toggle (`off` / `weak` / `strong`) in the drawing toolbar; persist preference in client storage and apply to new drawings and active editing without interfering with chart pan/zoom.

## 3. Floating Style Bar & Backwards-Compatible Persistence
- Clicking any drawn overlay shows a compact floating toolbar near the top of the chart (never blocking the active candles) supporting:
  - Color & line style switcher, lock/unlock toggle, delete.
  - For Fib overlays: preset selector (`经典` / `价格行为 OTE` / `黄金区间`), toggles for `对数坐标`、`反转`、`向右延伸`、`背景填充`, and a compact popover to toggle individual ratio levels.
  - For Position Plan: toggle `多头/空头`、configure `账户资金 / 单笔风险%`, and a one-click **"AI 评估此计划"** button that triggers Copilot analysis of the selected trade plan.
- **Migration Safety**: Extend persisted overlay records with optional `config` (e.g., `ratios`, `logMode`, `reverse`, `extendRight`, `fillOpacity`, `side`, `accountSize`, `riskPct`, `color`, `lineStyle`, `locked`). Old `localStorage` drawings without `config` MUST load seamlessly with sensible defaults.

## 4. Bidirectional AI Integration
- **Manual -> AI (`contextSerializer.ts`)**: Include concise structured summaries of active `proFibRetracement` / `proFibExtension` key levels (e.g., `0.382 / 0.5 / 0.618 / 1.0 / 1.618` exact prices) and `positionPlan` specs (side, entry, SL, TP, R:R, stop %, target %) in the serialized chart context so AI gives concrete critique.
- **AI -> Chart (`tools.ts` & `toolRuntime.ts`)**: Add 3 deterministic client tools validated by `priceGuard.ts`:
  - `drawFibRetracement({ startTimestamp, startPrice, endTimestamp, endPrice, preset?, logMode?, reverse?, extendRight?, label? })`
  - `drawFibExtension({ pointA, pointB, pointC, logMode?, extendRight?, label? })`
  - `drawPositionPlan({ side: 'long' | 'short', entryTimestamp, entryPrice, stopLoss, takeProfit, endTimestamp?, label? })`
  - Validate every price against `priceGuard.ts` AND validate logical ordering for `positionPlan` (`stopLoss < entry < takeProfit` for long, reversed for short); reject invalid plans with structured error messages so the model can self-correct.
  - AI-drawn overlays mount in `ai_overlay`, remain draggable/adjustable by the user on canvas, and show clean `ToolCallCard` summaries.

## 5. Phase 2 Pure Math & Alert Engine (DOM-Free)
Extend `src/lib/chart/fibonacciMath.ts` (and add `src/lib/chart/harmonicMath.ts`, `src/lib/chart/alertEngine.ts`) as pure deterministic TypeScript modules:
- **Fib Channel (`proFibChannel`)**:
  - 3 anchors: `A(i1, P1)`, `B(i2, P2)` define baseline slope; `C(i3, P3)` defines channel offset.
  - Linear: `k = (P2 - P1) / (i2 - i1)`, `dP = P3 - (P1 + k * (i3 - i1))`, `P(i, r) = P1 + k * (i - i1) + r * dP`.
  - Logarithmic (`logMode: true` and all positive prices; fallback linear otherwise): compute slope and offset in `ln(P)` space and restore via `Math.exp(...)`.
  - Default ratios: `[0, 0.236, 0.382, 0.5, 0.618, 1, 1.618]` (plus equal-channel preset `[0, 0.5, 1]`). Guard against vertical `i2 === i1`.
- **Fib Time Zone (`proFibTimeZone`)**:
  - NEVER multiply millisecond timestamps (`t2 - t1`) — A-share/US-stock weekends and lunch breaks will skew lines.
  - Strictly compute by bar index: `i_k = i1 + F_k * (i2 - i1)`, with default sequence `[0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144]` (configurable).
  - Support projecting lines into the future blank canvas area beyond `kLineDataList.length - 1` using verified bar pixel spacing, clipped cleanly to `bounding.left..bounding.right`.
- **Harmonic Patterns (`harmonicABCD` & `harmonicXABCD`)**:
  - `ABCD` (4 points): compute `BC/AB` retracement, `CD/BC` extension, and `CD/AB` price-leg symmetry (`AB=CD` check within tolerance).
  - `XABCD` (5 points): compute `B/XA`, `C/AB`, `D/BC`, `D/XA` ratios and deterministically classify standard bullish/bearish patterns (`Gartley`, `Bat`, `Butterfly`, `Crab`, `Deep Crab`, `Cypher`, `Shark`) using well-defined tolerance bands, returning `null` (display raw ratios only) when unmatched.
  - Render translucent bullish/bearish wing polygons (`XAB` & `BCD` for XABCD; `ABC` & `BCD` for ABCD), dashed ratio connector lines, and crisp ratio badges + pattern label at point `D`.

## 6. Timeframe Visibility Filtering (Zero-Loss Persistence Rule — Critical)
- Extend drawing `config` with optional `visibility?: { mode: 'all' | 'current_and_lower' | 'custom'; timeframes?: Timeframe[] }` (default `{ mode: 'all' }` so all existing Phase 1 drawings remain 100% compatible).
- **Store-as-Source-of-Truth Rule**: `userDrawings` storage MUST remain the single source of truth for all drawings of a `(market, symbol)` pair. `KLineChart` canvas ONLY mounts drawings passing `isDrawingVisibleOnTimeframe(drawing, activeTimeframe)`.
- NEVER overwrite the full stored array from `chart.getOverlays()` (doing so would silently wipe drawings hidden on the current timeframe). All create/update/drag/delete operations MUST patch `userDrawings` strictly by drawing `id`.
- `contextSerializer.ts` MUST only serialize drawings visible on the active timeframe (including active `proFibChannel` current-bar boundaries and `harmonicABCD`/`harmonicXABCD` pattern name, PRZ/point D & ratios) to keep AI context accurate and concise.

## 7. Live SSE Drawing Price-Touch Alerts (Local, Zero External Dependencies)
- Extend drawing `config` with optional `alert?: { enabled: boolean; condition: 'cross_either' | 'cross_up' | 'cross_down'; triggerMode: 'once' | 'once_per_bar'; triggeredAt?: number; lastTriggeredBarTs?: number; soundEnabled?: boolean; note?: string }`.
- **Target Price Evaluation (`alertEngine.ts`)**:
  - Support horizontal lines, trendlines/rays (evaluated dynamically at `currentBarIndex`), `proFibRetracement` / `proFibExtension` / `proFibChannel` (key enabled levels or channel bounds evaluated at `currentBarIndex`), `positionPlan` (entry / TP / SL levels), and `harmonicXABCD`/`harmonicABCD` (point D / PRZ).
  - Crossing logic MUST compare `prevLivePrice` vs `currLivePrice` against each target price (`(prev - target) * (curr - target) <= 0` respecting direction) ONLY after historical load completes and an initial live baseline price is established — NEVER fire stale alerts during initial history load or symbol switch.
  - Anti-spam: `once` auto-disables (or marks triggered) after firing; `once_per_bar` fires at most once per active candle `bucketTs`.
- **Alert UX & AI Anomaly Diagnosis**:
  - Primary notification: non-blocking in-app alert toast stack (guaranteed to work identically in Web and Tauri v2 WebView2 without extra OS plugins) + optional zero-dependency Web Audio API subtle chime (gracefully catching autoplay blocks).
  - Include a compact **"预警" badge & history popover** in `ChartToolbar` showing active drawing alerts count and recent triggered logs (click to jump/select drawing).
  - Every alert toast & triggered log entry provides a one-click **"AI 异动诊断"** button that immediately triggers Copilot with the triggered drawing details, hit price level, and latest live chart context.
  - Update `DrawingStyleBar.tsx` cleanly (compact popovers, still single-row `<= 36px` height without wrapping) to add: **周期可见性弹窗** and **触线预警开关/配置弹窗**.

## 8. Phase 3A Volume Tools & Price-Action Annotations
- **Pure Math Engine (`src/lib/chart/volumeProfileMath.ts`, DOM-Free)**:
  - `computeFixedRangeVolumeProfile(bars, startIndex, endIndex, { rowCount = 24, valueAreaPct = 0.7 })`:
    - Partition `[minLow, maxHigh]` into `rowCount` price bins; split each bar's volume into buy/sell (`close >= open` vs `close < open`) and distribute proportionally by price-range overlap across intersected bins.
    - Highest-volume bin = `POC`; greedily expand outward from `POC` adding the larger adjacent bin (above or below) until accumulated volume reaches `valueAreaPct * totalVolume` to obtain `VAH` and `VAL`.
    - Edge guards: zero volume, single bar, or `maxHigh === minLow` MUST return safely with zero `NaN`.
  - `computeAnchoredVwap(bars, anchorIndex, { stdevMultipliers = [1, 2] })`:
    - Typical price `TP = (H + L + C) / 3`; cumulatively compute `cumPV`, `cumVol`, volume-weighted variance (`cumPV2 / cumVol - vwap^2`, clamped `>= 0`), and `vwap ± k * stdev` bands per bar; zero-volume bars safely carry forward the previous valid value.
- **Caching & Performance**: Cache `proFRVP` / `anchoredVwap` calculations per overlay keyed by `(startIdx, endIdx, barCount, lastClose, lastVolume, rowCount/multipliers)` so crosshair moves return in O(1) without rescanning candles every frame, while live SSE ticks or anchor drags invalidate accurately.
- **Dynamic Polyline (`pathDrawing`)**: Uses `klinecharts v10.1.1` native `mouseDoubleClickEvent -> overlay.forceComplete()` (with `totalStep: 20`) plus `Enter` key completion via `overrideOverlay({ id, points: committedPoints })` and `Esc` cancellation. Deduplicate near-identical trailing points created by double-click.
- **Group Isolation, Visibility & Alerts**:
  - All 6 new tools (`proFRVP`, `anchoredVwap`, `proZoneBox`, `horizontalRay`, `pathDrawing`, `textCallout`) obey `user_overlay` / `ai_overlay` isolation, immutable new `extendData` references on `overrideOverlay`, and zero-loss timeframe visibility persistence.
  - `proFRVP` (`POC / VAH / VAL`), `anchoredVwap` (current bar VWAP), `proZoneBox` (upper/lower bounds), and `horizontalRay` (target price) MUST integrate into `alertEngine.ts`.
  - `DrawingToolbar.tsx` groups new tools into compact flyouts (**量价工具** & **标注/推演**, remembering last-used icon); `DrawingStyleBar.tsx` stays single-row (`<= 36px`).
- **AI Context (`contextSerializer.ts`)**: Concisely inject active visible `proFRVP` (range, POC, VAH, VAL), `anchoredVwap` (cost + % deviation), `proZoneBox` (label + bounds), and `horizontalRay` (target + note) — 1 compact line per drawing.

## 9. Phase 3B Drawing Efficiency, Undo/Redo, Shortcuts & Object Tree
- **Immutable Snapshot Command Stack (`src/lib/chart/drawingHistory.ts`, DOM-Free)**:
  - Maintain per-`(market, symbol)` immutable `past[]` / `future[]` stacks (max 50 entries) of full `PersistedUserDrawing[]` snapshots.
  - Every mutating user-drawing action (create, drag-end, style/config edit, clone, hide/show, lock/unlock, rename, exact coordinates edit, delete, batch delete, clear all, promote AI→User) MUST record the previous snapshot BEFORE mutating storage.
  - Executing `undo` / `redo` writes the restored full snapshot to `userDrawings` (preserving ALL timeframe-hidden drawings!) and re-syncs only the active timeframe's visible `user_overlay` items onto `KLineChart`, refreshing the in-memory alert cache and selection snapshot cleanly.
  - Never record history during initial symbol load, live SSE alert auto-updates (`lastTriggeredBarTs` / `triggeredAt`), or no-op updates.
- **Global Shortcut Safety Guard (`isEditableEventTarget`)**:
  - Centralize a pure `isEditableEventTarget(target: EventTarget | null)` helper in `src/lib/chart/shortcuts.ts` that blocks shortcuts whenever focus is inside `INPUT`, `TEXTAREA`, `SELECT`, `isContentEditable` / `[contenteditable="true"]`, or modal dialogs (`[role="dialog"]`, `[data-modal-open="true"]`), or during IME composition (`event.isComposing`).
  - Shortcuts (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Y`, `Ctrl/Cmd+Shift+Z`, `Ctrl/Cmd+D`, `Alt+H/T/F/V`, `Delete`/`Backspace`, `Esc`) MUST respect this guard.
  - `Delete` / `Backspace` MUST refuse to delete drawings with `locked: true`.
  - `Esc` follows strict priority: (1) close open modal/popover → (2) cancel active pending drawing → (3) deselect current overlay.
- **Non-Conflicting Canvas Interactions**:
  - `Shift+Drag` temporary measure ruler uses a capture-phase `mousedown` guard + `chart.setScrollEnabled(false)` (always restored on `mouseup`/`blur`/unmount) and renders a lightweight `pointer-events-none` HTML/SVG overlay computed via `computeMeasureStats()` — NEVER creates a `klinecharts` overlay, NEVER persists to `localStorage`, and NEVER pushes onto the undo stack.
  - `Ctrl/Cmd+Drag` cloning tracks modifier state at capture-phase `pointerdown` and duplicates the pre-drag original drawing on `onPressedMoveEnd` (fresh ID, deep-cloned config, `alert.enabled = false` to prevent duplicate alert spam), pushing one atomic undo snapshot.
  - Double-clicking a completed user overlay opens `CoordinatesModal` via `overlay.onDoubleClick` (zero conflict with `pathDrawing` double-click completion since `klinecharts` suppresses figure events while `isDrawing()` is true).
- **Manual Hide vs Timeframe Visibility**:
  - Store manual visibility toggle as `config.hidden?: boolean`, kept strictly separate from `config.visibility` (timeframe rules). Canvas mount & `contextSerializer.ts` skip drawings when `config.hidden === true || !isDrawingVisibleOnTimeframe(...)`.
- **UI Restraint & Anti-Occlusion**:
  - `FavoriteToolsBar` defaults to a non-occluding top-left safe position below the K-line OHLC legend, collapsible and draggable within chart bounds, persisted in `localStorage`.
  - `ObjectTreePanel` renders as a narrow toggleable drawer inside the chart area (`w-64`), never squeezing or obstructing `CopilotSidebar`.
