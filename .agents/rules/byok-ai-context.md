---
trigger: model_decision
description: Apply when implementing BYOK LLM configuration, chat streaming, system prompts, or OHLCV chart context serialization.
---

# BYOK Configuration & Chart-to-LLM Context Rules

## 1. BYOK Model Profiles
Support saving and switching multiple named provider profiles in `localStorage`:
- Fields: `id`, `name`, `baseUrl`, `apiKey` (optional for local Ollama), `modelId`, `temperature`.
- Provide one-click preset templates (OpenAI, DeepSeek, OpenRouter, Local Ollama) and a **"Test Connection"** button that sends a minimal ping request and displays latency (ms) or exact error details.

## 2. Chart Context Payload Format
Every chat turn automatically attaches a compact, deterministic snapshot of the active chart:
- Metadata: `symbol`, `timeframe`, `currentPrice`, `priceChange24hPct`, `timestampUtc`
- Precomputed Indicators (latest 3 bars): `EMA20`, `EMA50`, `RSI14`, `ATR14`
- Detected Structure: Recent 3 Swing Highs & 3 Swing Lows (price + timestamp)
- Existing Overlays: List of user/AI price lines currently on the chart
- Compact OHLCV CSV: Latest 120–150 candles formatted as `t,o,h,l,c,v` (Unix timestamp in seconds or compact delta index, trimmed trailing zeros)

## 3. Trading Persona Presets
Include selectable System Prompt presets (editable by the user):
1. **客观结构分析（默认）**：基于支撑阻力、趋势结构与波动率输出分析，自动调用画线工具标出关键位，禁止臆造未在上下文中出现的价格。
2. **价格行为分析（Price Action）**：聚焦关键位测试、突破/假突破、K 线实体与影线信号及盈亏比规划。
3. **风控与复盘助手**：审视用户拟定的入场/止损/止盈位，计算基于 ATR 的止损合理性与盈亏比。
