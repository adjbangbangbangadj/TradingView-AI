---
trigger: model_decision
description: Apply when implementing MCP Client connections, hybrid server/client tool routing, Next.js standalone runtime, or Tauri v2 desktop packaging.
---

# MCP Client & Tauri v2 Desktop Packaging Rules

## 1. MCP Client Architecture (Server-Side in Next.js Node Runtime)
- Use official `@modelcontextprotocol/sdk` strictly inside Node.js route handlers (`export const runtime = 'nodejs'`, `export const dynamic = 'force-dynamic'`).
- Support two configurable transport types:
  - **Remote (`streamable_http` / `sse`)**: URL + optional custom headers / Bearer token. Store full server configs strictly in client `localStorage` (SSR-safe) and forward per request via POST body/headers to `/api/mcp/*` and `/api/chat` — NEVER persist or `console.log` tokens/headers on the server.
  - **Local (`stdio`)**: Command + args + env. Strictly gated behind `process.env.ENABLE_LOCAL_MCP === 'true'` (enabled automatically when spawned by the Tauri desktop host, or explicitly opted in via `.env.local` in local dev). Reject `stdio` requests with a clear `403` JSON error when disabled.
- **Connection Lifecycle & Timeout**:
  - Enforce hard connect timeout (`8s`) and per-tool execution timeout (`15s`). Close ephemeral connections cleanly in `finally` blocks (or manage a bounded idle-TTL pool with explicit cleanup on abort/exit) so Stdio child processes never leak as zombies.
- **Hybrid Tool Routing (Critical)**:
  - Namespace all external MCP tools as `mcp__<serverId>__<toolName>` so they never collide with built-in chart/backtest tools (`drawHorizontalLine`, `createCustomIndicator`, `runBacktest`, etc.).
  - Convert MCP JSON Schema tool definitions safely into Vercel AI SDK tools (using `jsonSchema(...)` or equivalent verified against installed `node_modules/ai` types).
  - External MCP tools execute on the **server**; built-in chart & sandbox tools continue executing in the **browser**. Ensure the streaming loop handles mixed server + client tool calls seamlessly without dropping tool receipts or deadlocking.
  - Truncate oversized MCP tool responses to a maximum of `8,000` characters with an explicit `...[truncated]` marker to protect LLM context windows.
  - Raise `MAX_TOOL_STEPS` cleanly to `8` when MCP tools are active while keeping strict anti-loop protection.
- **UI**: Add an **"MCP 工具箱"** modal/drawer supporting add/edit/delete servers, **"测试连接并拉取工具列表"** (showing latency and discovered tools), per-tool enable/disable toggles, and distinct tool execution cards in `ChatMessageList` showing `[MCP · 服务器名]` + tool name + truncated output preview.

## 2. Next.js Standalone & Existing Architecture Compatibility (Critical)
- **NEVER** switch Next.js to `output: 'export'` (static export breaks `/api/chat`, `/api/market/*`, `/api/market/stream`, and server-side MCP).
- Use `output: 'standalone'` in `next.config.ts` while preserving `serverExternalPackages: ['undici']`.
- Provide a dedicated build preparation script (e.g. `scripts/prepare-standalone.mjs`) that:
  1. Copies `.next/static` to `.next/standalone/.next/static` and `public/` (if present) to `.next/standalone/public` so desktop WebView assets never 404.
  2. Verifies `.next/standalone/node_modules/undici` is bundled intact for proxy-aware `/api/market/stream` WS/SSE relays.
- Add a lightweight `GET /api/health` route returning `{ ok: true, mode, localMcpEnabled, timestamp }` for Tauri startup readiness polling.

## 3. Tauri v2 Desktop Host & M4 Sandbox Compatibility (Critical)
- Scaffold under `src-tauri/` using Tauri v2 conventions.
- **CSP Compatibility for M4 Blob Web Worker Sandbox**:
  - Configure `tauri.conf.json` security CSP explicitly to allow M4's self-contained Blob Web Worker (`worker-src 'self' blob:; child-src 'self' blob:;`) and local standalone server communication (`connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:*`), while keeping external network calls blocked inside the Worker sandbox itself.
- **Sidecar / Local Standalone Server Lifecycle**:
  - On desktop launch, bind a random available loopback port on `127.0.0.1`, spawn the local Next.js standalone server with `HOSTNAME=127.0.0.1`, `PORT=<free_port>`, `ENABLE_LOCAL_MCP=true`, and **inherit host proxy environment variables** (`HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`) so `/api/market/stream` WS/SSE works identically to browser mode.
  - Poll `http://127.0.0.1:<free_port>/api/health` until ready (with clear error screen on timeout), then navigate the main WebView window to the local URL.
  - Cleanly terminate the spawned Node child process (and its process tree on Windows) on window close / app exit (`RunEvent::Exit`) so no orphaned `node.exe` processes remain.
- **Dual-Mode Zero Regression**: Both `npm run dev` (pure Web mode) and `npm run tauri:dev` (Desktop mode) must continue working cleanly without breaking any existing M1–M4 unit tests.
