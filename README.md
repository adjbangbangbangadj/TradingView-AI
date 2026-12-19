# AI Chart Studio (BYOK)

> **本地优先（Local-First）的类 TradingView AI 看盘与量化回测工作台** —— 支持自配大模型（BYOK）、多市场自配行情源（BYOD）、本地交易体系知识库（BM25 RAG）、Web Worker 沙箱自定义指标与策略回测、MCP 外部工具箱混合协同调用，以及 Next.js Standalone / Tauri v2 桌面端运行。

---

## 一、核心特性

### 1. 多市场覆盖 + 统一服务端 SSE 实时推流网关
- **多市场行情**

  - **加密货币（Crypto）** 默认使用 Binance，可手动选择 OKX。WebSocket 连接慢时先读取同一交易所的快照，避免切换交易所造成跳价。
  - **MT5** 可选接入本机 Windows 终端，显示经纪商原生 K 线和 Tick 量。
  - **美股（US Equities）**：零密钥默认使用 Yahoo Finance（支持美东交易时段 `1h → 4h` 确定性聚合）；支持配置 **Finnhub WS**、**Alpaca IEX WS** 或 **Polygon.io** BYOD Key 获取盘中实时成交流。
  - **A 股（CN A-Shares）**：零密钥默认使用东方财富前复权（`fqt=1`）+ **腾讯财经自动容灾回退**（彻底规避并发 `UND_ERR_SOCKET` 连接重置），盘中接入东方财富实时 SSE 和备用快照，非交易时段自动进入休市静默；同时支持对接本地 **AkShare / Tushare 自定义 HTTP + SSE 桥接服务**。
- **零闪烁实时合成（`LiveCandleAggregator`）**：统一通过 `/api/market/stream` 服务端网关将上游 WS/SSE 归一化为标准事件流（密钥仅走请求头，URL 零暴露），前端兼容 `bar_replace` / `tick_delta` / `day_cumulative` 三种成交量口径，精确对齐各市场开收盘时间戳，实时更新 K 线而不重置缩放或丢失任何画线覆盖物。

### 2. BYOK 大模型看盘助手 + 确定性指标（No LLM Math）
- **任意 OpenAI 兼容模型即插即用**：内置 **OpenAI、DeepSeek、OpenRouter、本地 Ollama (`http://localhost:11434/v1`)** 等多套配置档案切换与一键连接延迟测试（`/api/ping`），经服务端 `/api/chat` 代理彻底解决浏览器跨域（CORS）限制。
- **拒绝大模型心算**：所有技术指标（`EMA20`、`EMA50`、`RSI14`、`ATR14`）与最近摆动高低点（Swing Highs / Lows）全部在 TypeScript 侧确定性预计算，搭配最近 ≤150 根紧凑 OHLCV CSV 快照注入上下文。
- **双向图表工具调用 & 防幻觉护栏**：
  - 模型可直接调用 `drawHorizontalLine`、`drawPriceRange`、`addIndicator`、`switchTimeframe`、`clearAiDrawings` 操作左侧 `KLineChart`。
  - 内置价格偏离防幻觉校验（默认允许现价 ±50% 范围内）与**动态均线软拦截**（禁止把动态 EMA/MA/BOLL 画成静态水平线，自动引导改调 `addIndicator`）。

### 3. 本地交易体系知识库（Local-First Playbook & BM25 RAG）
- 支持上传 `.md` / `.txt` 交易手册、粘贴笔记、内联编辑及一键导入内置示例手册（《双均线回踩 + ATR 风控手册》），全部保存在本地浏览器 `IndexedDB`（零外部向量库依赖，私密策略永不上传第三方存储）。
- **双层上下文注入**：Tier 1「置顶核心铁律」（常驻注入）+ Tier 2「中英文混合 CJK Bigram + 关键词 BM25 检索」（结合当前趋势、RSI 超买超卖与波动率自动扩词检索 Top-K 规则片段）。
- 启用交易体系后，AI 回复强制输出规则核验清单与显式引用（如 `[依据: 手册名 > 入场条件]`），违背规则时明确给出「观望」结论，并在消息气泡顶部展示可折叠的**「本次命中规则片段」**徽标。

### 4. 专业手动画线交互 + 多周期（MTF）共振诊断
- **左侧竖向画线工具栏**：支持指针选择、水平线、趋势线段、趋势射线、价格区间矩形（自动显示涨跌幅百分比）、斐波那契回调、K 线磁吸（`weak_magnet`）、选中删除与一键清空手绘；按 `${market}:${symbol}` 本地持久化恢复。
- **AI 点评手绘线**：自动提取用户画线锚点并确定性计算趋势线在最新 K 线处的**线性投影价**与斐波那契分位，一键点击「点评我的画线」即可评估手绘位置与量价结构的契合度。
- **Token 安全的多周期共振条**：自动按市场拉取三周期（加密货币/美股 `1d + 4h + 15m`；A 股自动跳过 `4h` 采用 `1d + 1h + 15m`），顶部实时展示三周期多空共振状态并支持一键「多周期共振诊断」。

### 5. Web Worker 沙箱自定义指标 + 本地策略回测引擎
- **零泄漏 Web Worker 安全沙箱**：AI 生成或用户编辑的指标与策略脚本严格运行在独立 `Blob` URL Web Worker 中——启动即物理抹除 `fetch`、`WebSocket`、`XMLHttpRequest`、`indexedDB`、`localStorage`、`postMessage` 等全局接口，叠加作用域参数遮蔽与 **2000ms 硬超时强杀（`worker.terminate()` + 自动自愈重建）**，确保本地 `localStorage` 中的 API Key 绝对无法被脚本读取或外传。
- **`createCustomIndicator`（Worker-to-Cache 模式）**：预注入 `sma`、`ema`、`rsi`、`atr`、`highest`、`lowest`、`stdev`、`crossOver`、`crossUnder` 确定性辅助函数；Worker 异步计算时间戳查表缓存，主线程 `KLineChart` `calc()` 仅做 `O(1)` 纯查表，并在实时 SSE 行情下以 `1000ms` Leading+Trailing 节流平滑刷新。
- **`runBacktest` 本地策略回测**：针对最多 `500` 根**已收盘历史快照 K 线**（自动剔除未收盘实时柱防重绘，且不随实时 SSE Tick 重复重跑）执行含手续费（`feeBps`）与滑点（`slippageBps`）的因果撮合；在主图独立分组 `backtest_overlay` 绘出买卖点标记，展开底部可折叠**回测报告面板**（总收益 vs Buy & Hold、胜率、利润因子、盈亏比、最大回撤、纯 SVG 双曲线资金图、点击任意成交行自动滚动居中 K 线），并将完整 KPI 回传给大模型做深度复盘。

### 6. MCP Client 外部工具箱 + Standalone / Tauri v2 桌面端
- **混合协同工具路由**：支持挂载外部 MCP Server（远程 `Streamable HTTP` / `SSE` 与本地 `Stdio`），工具统一命名空间化为 `mcp__<serverId>__<toolName>`；同一轮流式对话中可无缝完成**「服务端懒连接调用外部 MCP 拉取财经新闻/财报/因子 → 模型提取关键事件价位 → 浏览器端调用画线/指标/回测工具上屏渲染」**。
- **双模式架构**：既支持纯 Web 模式（`npm run dev` / `npm run start:standalone`），也支持通过 **Tauri v2** 托管本地 Next.js `output: 'standalone'` 独立服务打包为 Windows 桌面应用。

---

## 二、技术栈与目录结构

- **核心框架**：Next.js `16.5` (App Router, `output: 'standalone'`) + React `19` + TypeScript `~5.9` (Strict) + Tailwind CSS `v4` + Zustand `v5`
- **图表引擎**：`klinecharts@10.1.1`（纯客户端生命周期管理 + 三层覆盖物隔离 `user_overlay` / `ai_overlay` / `backtest_overlay`）
- **AI 与协议层**：Vercel AI SDK (`ai@7`, `@ai-sdk/openai-compatible`, `@ai-sdk/react`) + 官方 `@modelcontextprotocol/sdk@1.32.2` + `zod@4`
- **网络与桌面宿主**：`undici`（支持 `HTTP_PROXY` / `HTTPS_PROXY` 代理感知上游 WS/SSE）+ Tauri v2 (`2.13.1`)
- **测试体系**：`vitest`（25 个测试套件 / 120 项单元测试）

```text
TradingView-AI/
├── src/
│   ├── app/
│   │   ├── page.tsx                     # 工作台单页入口
│   │   └── api/
│   │       ├── chat/route.ts            # BYOK 流式对话 + MCP 服务端工具 & 浏览器工具混合路由
│   │       ├── ping/route.ts            # BYOK 模型连接与延迟探测
│   │       ├── health/route.ts          # Standalone / Tauri 宿主就绪健康检查
│   │       ├── mcp/test/route.ts        # MCP Server 连接探测与工具列表发现
│   │       └── market/                  # klines / ticker / test / stream (统一 SSE 实时推流网关)
│   ├── components/
│   │   ├── chart/                       # KLineChartView, ChartToolbar, DrawingToolbar, MtfResonanceStrip,
│   │   │                                # DataSourceModal, CustomIndicatorModal, BacktestReportPanel (纯 SVG)
│   │   ├── ai/                          # CopilotSidebar, ByokSettingsModal, McpToolboxModal, ChatMessageList, ToolCallCard
│   │   ├── playbook/                    # PlaybookManager, PlaybookCitationBadge
│   │   └── layout/Workspace.tsx         # 75% 图表区 + 25% AI Copilot 双栏响应式工作台
│   ├── lib/
│   │   ├── market/                      # 多市场 REST 适配器、容灾重试、SSE 客户端、LiveCandleAggregator、MTF 聚合
│   │   ├── indicators/                  # 确定性 EMA / SMA / RSI / ATR 与 Swing 摆动高低点算法
│   │   ├── chart/                       # ChartController、防幻觉价格护栏、自定义指标 O(1) 缓存表、手绘持久化
│   │   ├── playbook/                    # IndexedDB 存储、Markdown 标题分块器、中英文混合 BM25 检索器
│   │   ├── sandbox/                     # 零泄漏 Blob Web Worker 源码、2000ms 超时客户端、确定性策略回测引擎
│   │   ├── mcp/                         # MCP 懒连接管理器、命名空间防冲突、Stdio/私网安全守卫、密钥脱敏、8000 字截断
│   │   ├── ai/                          # 盘面上下文序列化器、流派 System Prompt 预设、工具 Schema 与步数预算控制
│   │   └── store/                       # Zustand 状态库 (market, dataSource, chart, settings, playbook, mtf, customIndicator, backtest, mcp)
│   └── __tests__/                       # 安全沙箱、回测撮合、指标缓存、覆盖物隔离、MCP 协议与 Standalone 单元测试
├── scripts/
│   ├── prepare-standalone.mjs           # 构建后静态资源复制与 undici 完整性校验
│   ├── run-standalone.mjs               # Standalone 本地宿主启动器（随机端口、健康轮询、进程树清理）
│   ├── standalone-entry.cjs             # Stdin 管道看门狗入口（宿主崩溃时自动退出防孤儿 node.exe）
│   └── fetch-node-sidecar.mjs           # 按需拉取官方 Node LTS sidecar（gitignored，绝不入库）
├── desktop-splash/index.html            # Tauri 启动加载页与异常诊断视图
└── src-tauri/                           # Tauri v2 桌面宿主 Rust 工程 (Cargo.toml, tauri.conf.json, src/lib.rs)
```

---

## 三、快速开始（Web 开发与 Standalone 独立运行）

### 环境要求
- **Node.js**：建议 `v22 LTS` / `v24 LTS` 或更高版本（含 `npm`）

### 1. 安装依赖与开发启动
```bash
npm install
npm run dev
```
启动后浏览器访问 `http://localhost:3000`（或 `http://127.0.0.1:3000`）。

### 2. 类型检查与单元测试
```bash
npm run typecheck
npm test
```

### 3. 构建并运行 Next.js Standalone 独立服务端
本项目使用 `output: 'standalone'`（保留全部服务端 API 代理、SSE 实时行情流与 MCP Client 能力，**不使用**静态导出 `output: 'export'`）：

```bash
# 1) 编译生产包并自动准备 .next/standalone 静态资源、校验 undici 完整性
npm run build

# 2) 仅校验已构建的 standalone 目录完整性（可选）
npm run verify:standalone

# 3) 启动 Standalone 服务（默认自动分配 127.0.0.1 空闲端口并开启 ENABLE_LOCAL_MCP=true）
npm run start:standalone
```
如需固定端口启动（例如 `3000` 端口）：
```powershell
# Windows PowerShell
$env:PORT="3000"; npm run start:standalone
```
```bash
# macOS / Linux
PORT=3000 npm run start:standalone
```

---

## 四、配置指南（BYOK / BYOD / MCP / 环境变量）

### Windows 本机 MT5 行情（可选）

在项目根目录用 64 位 Python 3.14 安装依赖，已安装的机器可跳过。

```powershell
python -m venv .venv-mt5
.\.venv-mt5\Scripts\python.exe -m pip install -r scripts\requirements-mt5.txt
```

打开并登录本机 MT5。启动项目后通过 localhost 访问网页，在右侧 **行情** 中选择贵金属、能源、外汇等分类，点击标有 MT5 的品种，或在全部分类下输入经纪商的完整代码（保留后缀和大小写），选择 MT5 终端。首次读取会将该品种加入终端的市场报价列表。此功能只读行情，不提交交易，不需要在网页输入登录信息。仅供本机使用，请将服务绑定到回环地址，例如 `npm run dev -- --hostname 127.0.0.1`。

服务会按需启动 Python 进程，约每 50 毫秒检查报价和原生 K 线，合并两次检查之间的变化。图表沿用终端的最高价、最低价和 Tick 量，无法从这些快照还原每笔 Tick。断线期间不混入其他报价源。休市时如果无法校准时钟，请等待新报价，或按经纪商当前时差手动指定偏移。

- `MT5_TERMINAL` 可指定完整终端路径，默认使用 `C:\Program Files\MetaTrader 5\terminal64.exe`。
- `MT5_PYTHON` 可指定兼容的 Python 解释器，默认使用 `python`。独立部署时在该解释器环境内单独安装依赖。
- `MT5_OFFSET_MINUTES` 可设置终端时间戳相对 UTC 的偏移分钟数。如终端返回的时间比 UTC 快两小时则填 120。当前偏移应用于整段历史，跨夏令时的历史时间可能有一小时偏差。

> **隐私与安全原则**：所有大模型 API Key、行情源 API Key 以及 MCP 访问令牌**仅保存在您本地浏览器的 `localStorage` 中**，按单次请求通过请求体/Header 转发至本地服务端路由，**服务端永不落盘、永不打印日志，且所有错误回执均做自动脱敏（`***`）**。

### 1. BYOK 大模型配置
点击右侧栏顶部的 **「配置 BYOK 模型」** 按钮，可一键套用预设模板或自定义任意 OpenAI 兼容接口，点击 **「测试连接」** 验证延迟后保存：

| 服务商 | Base URL 示例 | 常见 Model ID 示例 | API Key |
| :--- | :--- | :--- | :--- |
| **DeepSeek** | `https://api.deepseek.com/v1` | `deepseek-chat` / `deepseek-reasoner` | 必填 |
| **OpenAI** | `https://api.openai.com/v1` | `gpt-4o` / `gpt-4.1` | 必填 |
| **OpenRouter** | `https://openrouter.ai/api/v1` | `anthropic/claude-3.7-sonnet` 等 | 必填 |
| **Gemini (OpenAI 兼容)** | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-pro` / `gemini-2.5-flash` | 必填 |
| **本地 Ollama** | `http://localhost:11434/v1` | `qwen2.5:14b` / `deepseek-r1:14b` | 可留空 |

### 2. BYOD 多市场数据源配置
点击顶部工具栏右侧的 **「数据源」** 按钮按市场独立配置并点击「测试数据源」：
- **加密货币**：无需 Key，可在 `Binance Public`（主）与 `OKX Public WS`（备）之间切换。
- **美股**：
  - 默认 `Yahoo Finance`（免 Key，自动聚合 `4h`）；
  - 盘中实时流可填入 **Finnhub API Key**（免费注册即可获得实时成交流 WS）或 **Alpaca API Key + Secret**，或使用 **Polygon.io API Key**。
- **A 股**：
  - 默认 `东方财富公开行情（前复权）`（免 Key，内置腾讯财经自动回退）；
  - **本地自定义 HTTP 桥接（如自建 AkShare / Tushare Python 服务）**：
    - 历史 K 线接口（如 `http://127.0.0.1:8000/klines`）：接收查询参数 `?symbol=600519&interval=1d&limit=500`，返回 JSON 数组或 `{ "displayName": "贵州茅台", "candles": [{ "timestamp": 1735689600000, "open": 1500, "high": 1530, "low": 1495, "close": 1520, "volume": 25000 }] }`（时间戳支持秒或毫秒，字段亦兼容简写 `t,o,h,l,c,v`）。
    - 可选实时 SSE 接口（如 `http://127.0.0.1:8000/stream`）：推送 `data: {"type":"tick","market":"cn_a_share","symbol":"600519","price":1521.5,"timestamp":1735693200000,"volume":100,"volumeMode":"tick_delta"}\n\n`。

### 3. MCP 外部工具箱配置
点击右侧栏顶部的 **「MCP」** 按钮打开工具箱：
1. **远程 `Streamable HTTP`（推荐）或 `SSE`**：填写 Endpoint URL、可选 Bearer Token 或自定义请求头 JSON → 点击 **「测试连接并拉取工具列表」** → 按需勾选允许暴露给大模型的具体工具。
2. **本地 `Stdio` 子进程**：
   - 出于安全防护，**Web 开发模式（`npm run dev`）默认锁定 `Stdio`**（服务端返回 `403 STDIO_DISABLED`）。
   - 在 **Tauri 桌面端** 或 **`npm run start:standalone`** 下自动解锁；若需在本地 `npm run dev` 调试 `Stdio` MCP，请在 `.env.local` 中设置 `ENABLE_LOCAL_MCP=true`。
   - 启用 `Stdio` 后，服务端强制校验同源 `Origin`、回环 `Host`（仅限 `127.0.0.1` / `localhost`）以及自定义头 `X-Chart-Studio-Client: 1`，阻止任何外部网页跨站调用本机命令。
3. **私网保护开关**：公网部署时可勾选弹窗右上角「屏蔽私网/回环地址」（或在环境变量中设置 `MCP_BLOCK_PRIVATE_HOSTS=true`）。

### 4. 可选环境变量（`.env.local`）
可参考 [`.env.example`](./.env.example) 按需创建 `.env.local`：
```ini
# 覆盖服务端拉取 Binance 历史 K 线的镜像域名
BINANCE_REST_BASE=https://data-api.binance.vision

# 是否在 Web 模式下允许执行本地 Stdio MCP 子进程（桌面端自动开启）
ENABLE_LOCAL_MCP=false

# 公网部署时设为 true，禁止远程 MCP 连接 127.0.0.1 / 局域网地址
MCP_BLOCK_PRIVATE_HOSTS=false

# 如需通过本地代理访问海外行情（Binance / OKX / Yahoo / Finnhub），可在启动终端设置：
# HTTPS_PROXY=http://127.0.0.1:7890
# HTTP_PROXY=http://127.0.0.1:7890
```

---

## 五、Tauri v2 桌面端（Windows）开发与打包步骤

桌面端工程位于 [`src-tauri/`](./src-tauri)，启动时自动在 `127.0.0.1` 分配空闲端口拉起 Next.js Standalone 服务、继承系统代理环境变量（`HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY`）、自动解锁本地 `Stdio` MCP，并在窗口关闭或异常退出时通过 `taskkill /T /F` + Stdin 管道看门狗双重机制清理 `node.exe` 子进程树。

### 1. 前置编译环境（Windows）
1. **Microsoft Edge WebView2 Runtime**（Windows 10/11 通常已内置）
2. **Visual Studio Build Tools**（勾选 **「使用 C++ 的桌面开发」/ Desktop development with C++**）
3. **Rust 工具链**：通过 [rustup.rs](https://rustup.rs/) 安装稳定版（确保 `rustc --version` 与 `cargo --version` 可用）

### 2. 桌面开发模式联调
```bash
npm run tauri:dev
```
> 开发模式下直接连接 `next dev`（`http://127.0.0.1:3000`），支持前端热更新。

### 3. 打包独立 Windows 安装包（NSIS `.exe`）
```bash
# 步骤 1（可选但推荐）：按需下载官方 Node.js LTS sidecar 至 src-tauri/binaries/
# 注：该目录已加入 .gitignore，二进制不会提交进 Git 仓库；若跳过此步，运行时将自动回退调用系统 PATH 中的 node
npm run tauri:fetch-node

# 步骤 2：自动执行 next build + prepare-standalone 并编译打包 Tauri 安装程序
npm run tauri:build
```
打包完成后，安装程序位于 `src-tauri/target/release/bundle/nsis/`。

---

## 六、风险提示与免责声明

本项目仅作为技术看盘辅助、量化指标可视化与历史数据策略回测工具，**不构成任何投资或交易建议**。大模型输出的分析结论与回测历史表现不代表未来收益，实盘交易请严格做好独立判断与风险控制。
