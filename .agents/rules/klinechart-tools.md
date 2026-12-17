---
trigger: model_decision
description: Apply when implementing or modifying KLineChart rendering, overlays, indicators, or LLM-to-Chart Tool Calling actions.
---

# KLineChart & Bidirectional Tool Calling Rules

## 1. Chart Controller Abstraction
Decouple AI tool execution from React state via a typed `ChartController` interface bound to the live `klinecharts` instance.

## 2. Required AI Chart Action Tools (MVP)
Expose the following strictly typed tools to the LLM (using Zod schemas):
- `drawHorizontalLine({ price: number, label: string, color?: string, style?: 'solid' | 'dashed' })`: Draws a labeled horizontal price line (support, resistance, entry, stop-loss, take-profit).
- `drawPriceRange({ startPrice: number, endPrice: number, label: string, color?: string })`: Highlights a key supply/demand zone or risk-reward zone.
- `addIndicator({ name: 'EMA' | 'MA' | 'RSI' | 'MACD' | 'BOLL' | 'VOL', params?: number[], pane?: 'main' | 'sub' })`: Adds or updates a technical indicator on the chart.
- `switchTimeframe({ timeframe: '15m' | '1h' | '4h' | '1d' })`: Switches chart interval for multi-timeframe inspection.
- `clearAiDrawings()`: Removes only AI-generated overlays (tag AI overlays with a dedicated `groupId: 'ai_overlay'` so user hand-drawn lines are preserved).

## 3. Anti-Hallucination Price Guard
Before executing `drawHorizontalLine` or `drawPriceRange`, validate that the requested price is within reasonable bounds of the current visible price range (e.g., within 50% of current close) unless explicitly confirmed, and return a structured execution receipt (`{ ok: true, overlayId }` or `{ ok: false, reason }`) back to the LLM.

## 4. Drawing Discipline & Cleanup Policy (M1 Live-Test Learnings)
1. **No Static Lines for Dynamic Indicators**: When referencing dynamic indicators (`EMA`, `MA`, `BOLL`), the model MUST invoke `addIndicator` instead of plotting the current indicator value as a static `drawHorizontalLine`. Limit static horizontal support/resistance lines to **at most 2–3 most critical levels** per turn to avoid cluttering the canvas.
2. **Switch Cleanup Strategy**:
   - Switching `symbol` or `market` MUST immediately clear all `groupId: 'ai_overlay'` overlays so stale price levels never bleed across instruments.
   - Switching `timeframe` MUST either tag AI overlays with their originating `timeframe` or automatically clear previous-timeframe AI overlays (default: auto-clear on timeframe switch, except when triggered inside a multi-timeframe AI tool step if desired, or cleanly clear on every timeframe change so every chart view starts clean).

## 5. Verified klinecharts v10.1.1 API Signatures (from `node_modules/klinecharts/dist/index.d.ts`)
> v10 is NOT v9: there is no `applyNewData` / `updateData` / `loadMore`. Data flows exclusively through a `DataLoader`.

```ts
init(ds: HTMLElement | string, options?: Options): Nullable<Chart>
dispose(dcs: HTMLElement | Chart | string): void
registerOverlay<E>(template: OverlayTemplate<E>): void      // template: { name, totalStep?, createPointFigures?, needDefault*Figure?, ... }

// Data (Store methods on Chart)
chart.setSymbol(symbol: { ticker: string; pricePrecision?: number; volumePrecision?: number }): void
chart.setPeriod(period: { type: 'second'|'minute'|'hour'|'day'|'week'|'month'|'year'; span: number }): void
chart.setDataLoader(loader: DataLoader): void
interface DataLoader {
  getBars(p: { type: 'init'|'forward'|'backward'|'update'; timestamp: number|null; symbol: SymbolInfo; period: Period;
               callback: (data: KLineData[], more?: boolean | { backward?: boolean; forward?: boolean }) => void }): void | Promise<void>
  subscribeBar?(p: { symbol: SymbolInfo; period: Period; callback: (data: KLineData) => void }): void
  unsubscribeBar?(p: { symbol: SymbolInfo; period: Period }): void
}
chart.getDataList(): KLineData[]
chart.getVisibleRange(): { from; to; realFrom; realTo }     // indices into getDataList()
chart.resetData(): void
chart.setStyles(value: string | DeepPartial<Styles>): void  // 'dark' | 'light' built-in

// Indicators — NOTE: v10 signature has no paneOptions arg
chart.createIndicator(value: string | IndicatorCreate, isStack?: boolean): Nullable<string /* indicatorId */>
  // IndicatorCreate = { name, id?, paneId?, calcParams?, styles?, visible?, ... }
  // paneId omitted => a NEW sub pane 'indicator_pane_*' is created. Main pane id = 'candle_pane'.
chart.overrideIndicator(override: IndicatorCreate): boolean
chart.removeIndicator(filter?: { id?; paneId?; name? }): boolean
chart.getIndicators(filter?: { id?; paneId?; name? }): Indicator[]

// Overlays
chart.createOverlay(value: string | OverlayCreate | Array<string | OverlayCreate>): Nullable<string> | Array<Nullable<string>>
  // OverlayCreate = { name, id?, groupId?, paneId?, points?: Partial<{timestamp; dataIndex; value}>[], extendData?, styles?, lock?, visible?, zLevel? ,... }
chart.overrideOverlay(override: Partial<OverlayCreate>): boolean
chart.removeOverlay(filter?: { id?; groupId?; name?; paneId? }): boolean   // AI cleanup: removeOverlay({ groupId: 'ai_overlay' })
chart.getOverlays(filter?: { id?; groupId?; name?; paneId? }): Overlay[]
```
Built-in overlay names: `horizontalStraightLine`, `priceLine`, `horizontalRayLine`, `horizontalSegment`, `straightLine`, `rayLine`, `segment`, `priceChannelLine`, `parallelStraightLine`, `fibonacciLine`, `simpleAnnotation`, `simpleTag`, `verticalStraightLine`, ... This project registers custom `aiPriceLine` (full-width line + label) and `aiPriceRange` (full-width zone + label) in `src/lib/chart/overlays.ts`.
