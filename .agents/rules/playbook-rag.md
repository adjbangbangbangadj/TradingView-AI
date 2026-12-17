---
trigger: model_decision
description: Apply when implementing local trading playbook/notes storage, document chunking, local retrieval (RAG), or system-prompt injection for user trading systems.
---

# Local Trading Playbook & System-Strict Analysis Rules

## 1. Local-First Storage (Zero External Vector DB)
- Store user trading playbooks and notes locally in browser `IndexedDB` (with safe fallback / metadata sync in Zustand). Never upload private playbooks to third-party storage servers; only the selected/retrieved excerpts are sent to the user's configured BYOK LLM endpoint during chat.
- Support uploading `.md` / `.txt` files, pasting raw Markdown notes, editing inline, toggling active/inactive status, and deleting documents.
- Provide a built-in one-click **"导入示例交易体系"** (e.g., `双均线回踩 + ATR 风控手册.md`) so users and automated tests can verify the workflow immediately.

## 2. Two-Tier Context Injection (Pinned Rules + Local Retrieval)
Do NOT blindly dump massive documents into every prompt:
- **Tier 1 — Core Hard Rules (Pinned)**: Allow marking short rule sections or a dedicated "核心铁律" block as `pinned` (capped at ~1,200 chars), always injected into the system prompt.
- **Tier 2 — Hybrid Local Retrieval**: Split imported documents by Markdown headings (`#`, `##`, `###`) and paragraphs into chunks (~300–500 chars with section path metadata like `文档名 > 章节名`). Implement a deterministic, zero-dependency local retriever supporting **both Chinese (CJK bigrams/tokens) and English keywords** (TF-IDF / BM25 scoring), retrieving the Top-K (default 3–4, total ≤ 2,500 chars) chunks most relevant to the user's query + current chart regime (trend, RSI overbought/oversold, volatility).

## 3. Strict Adherence & Verifiable Citations
When at least one trading playbook is active:
- Instruct the LLM to evaluate the current chart **strictly against the user's active playbook rules**.
- Require explicit rule citations in the response (e.g., `[依据: 手册名 > 入场条件]`) and a compact **规则核验清单** (`符合` / `不符合` / `待确认`) before giving any trade plan.
- If the current market setup violates the user's rules, the AI MUST explicitly conclude **"观望 / 不满足入场条件"** instead of forcing a trade setup.
- Display a collapsible **"本次命中规则片段"** badge above or inside the assistant turn so the user can verify which local playbook chunks were injected.
