import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { UIMessage } from 'ai';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  BASE_MAX_TOOL_STEPS,
  computeRemainingStepBudget,
  MCP_MAX_TOOL_STEPS,
  resolveMaxToolSteps,
  shouldClientHandleToolCall,
} from '../lib/ai/toolRuntime';
import { McpConnectionManager, probeMcpServer } from '../lib/mcp/connection';
import { MCP_MAX_RESULT_CHARS } from '../lib/mcp/result';
import { buildMcpToolSet } from '../lib/mcp/toolSet';
import type { McpServerConfig } from '../lib/mcp/types';

async function createInMemoryFinanceMcpServer() {
  const mcpServer = new McpServer({ name: 'mock-finance-mcp', version: '1.2.0' });

  mcpServer.registerTool(
    'get_crypto_news',
    {
      description: 'Fetch latest crypto news & key event levels',
      inputSchema: { symbol: z.string() },
    },
    async ({ symbol }) => ({
      content: [
        {
          type: 'text',
          text: `[${symbol}] ETF 净流入创新高，机构重点关注支撑位 44200 与突破阻力位 45800。`,
        },
      ],
    }),
  );

  mcpServer.registerTool(
    'huge_report',
    {
      description: 'Returns a payload > 8000 chars',
      inputSchema: {},
    },
    async () => ({
      content: [{ type: 'text', text: 'R'.repeat(MCP_MAX_RESULT_CHARS + 1200) }],
    }),
  );

  mcpServer.registerTool(
    'slow_tool',
    {
      description: 'Simulates hung upstream tool',
      inputSchema: {},
    },
    async () => {
      await new Promise((r) => setTimeout(r, 1500));
      return { content: [{ type: 'text', text: 'too late' }] };
    },
  );

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await mcpServer.connect(serverTransport);
  return { mcpServer, clientTransport };
}

const TEST_SERVER_CFG: McpServerConfig = {
  id: 'news',
  name: '财经快讯源',
  enabled: true,
  transport: 'streamable_http',
  url: 'http://127.0.0.1:4410/mcp',
};

describe('McpConnectionManager, lazy toolSet execution & hybrid step budget', () => {
  it('discovers tools via probeMcpServer and closes transport cleanly', async () => {
    const { mcpServer, clientTransport } = await createInMemoryFinanceMcpServer();
    let closeCount = 0;
    const origClose = clientTransport.close.bind(clientTransport);
    clientTransport.close = async () => {
      closeCount += 1;
      await origClose();
    };

    const probe = await probeMcpServer(TEST_SERVER_CFG, {
      transportFactory: () => clientTransport,
    });

    expect(probe.ok).toBe(true);
    expect(probe.serverInfo).toEqual({ name: 'mock-finance-mcp', version: '1.2.0' });
    expect(probe.tools?.map((t) => t.name)).toEqual([
      'get_crypto_news',
      'huge_report',
      'slow_tool',
    ]);
    expect(closeCount).toBeGreaterThanOrEqual(1);
    await mcpServer.close();
  });

  it('connects lazily ONLY when an MCP tool is invoked, truncates >8000 chars, and enforces callTimeoutMs', async () => {
    let factoryCalls = 0;
    let activeCleanup: (() => Promise<void>) | null = null;

    const ac = new AbortController();
    const manager = new McpConnectionManager({
      signal: ac.signal,
      connectTimeoutMs: 2000,
      callTimeoutMs: 150,
      transportFactory: () => {
        factoryCalls += 1;
        const [clientT, serverT] = InMemoryTransport.createLinkedPair();
        // Spin up linked in-memory server synchronously before start()
        const srv = new McpServer({ name: 'lazy-mcp', version: '1.0.0' });
        srv.registerTool(
          'get_crypto_news',
          { description: 'News', inputSchema: { symbol: z.string() } },
          async ({ symbol }) => ({
            content: [{ type: 'text', text: `News for ${symbol}: support 44200` }],
          }),
        );
        srv.registerTool(
          'huge_report',
          { description: 'Huge', inputSchema: {} },
          async () => ({
            content: [{ type: 'text', text: 'Z'.repeat(MCP_MAX_RESULT_CHARS + 500) }],
          }),
        );
        srv.registerTool(
          'slow_tool',
          { description: 'Slow', inputSchema: {} },
          async () => {
            await new Promise((r) => setTimeout(r, 800));
            return { content: [{ type: 'text', text: 'late' }] };
          },
        );
        void srv.connect(serverT);
        activeCleanup = () => srv.close();
        return clientT;
      },
    });

    const built = buildMcpToolSet(
      [
        {
          config: TEST_SERVER_CFG,
          tools: [
            {
              name: 'get_crypto_news',
              description: 'News',
              inputSchema: { type: 'object', properties: { symbol: { type: 'string' } } },
              enabled: true,
            },
            {
              name: 'huge_report',
              description: 'Huge',
              inputSchema: { type: 'object', properties: {} },
              enabled: true,
            },
            {
              name: 'slow_tool',
              description: 'Slow',
              inputSchema: { type: 'object', properties: {} },
              enabled: true,
            },
            {
              name: 'disabled_tool',
              inputSchema: { type: 'object', properties: {} },
              enabled: false,
            },
          ],
        },
      ],
      manager,
    );

    expect(built.count).toBe(3);
    expect(Object.keys(built.tools)).toEqual([
      'mcp__news__get_crypto_news',
      'mcp__news__huge_report',
      'mcp__news__slow_tool',
    ]);
    // LAZY guarantee: zero transport connections opened during toolSet construction!
    expect(factoryCalls).toBe(0);

    // 1. First tool execution triggers exactly one connection
    const newsTool = built.tools['mcp__news__get_crypto_news']!;
    const out1 = (await newsTool.execute!(
      { symbol: 'BTCUSDT' },
      { toolCallId: 'tc1', messages: [], context: {} },
    )) as { ok: boolean; text: string; serverName: string };
    expect(factoryCalls).toBe(1);
    expect(out1.ok).toBe(true);
    expect(out1.serverName).toBe('财经快讯源');
    expect(out1.text).toContain('News for BTCUSDT: support 44200');

    // 2. Second tool reuses existing connection and enforces 8000-char truncation
    const hugeTool = built.tools['mcp__news__huge_report']!;
    const out2 = (await hugeTool.execute!(
      {},
      { toolCallId: 'tc2', messages: [], context: {} },
    )) as { ok: boolean; truncated: boolean; text: string };
    expect(factoryCalls).toBe(1);
    expect(out2.ok).toBe(true);
    expect(out2.truncated).toBe(true);
    expect(out2.text.endsWith('...[truncated]')).toBe(true);

    // 3. Slow tool hits hard timeout without throwing, returning { ok: false }
    const slowTool = built.tools['mcp__news__slow_tool']!;
    const out3 = (await slowTool.execute!(
      {},
      { toolCallId: 'tc3', messages: [], context: {} },
    )) as { ok: boolean; text: string };
    expect(out3.ok).toBe(false);
    expect(out3.text).toContain('timed out');

    // Idempotent closeAll()
    await manager.closeAll();
    await manager.closeAll();
    await (activeCleanup as (() => Promise<void>) | null)?.();
  });

  it('computes non-inflating hybrid step budgets (5 base / 8 with MCP) and whitelists client onToolCall', () => {
    expect(resolveMaxToolSteps(0)).toBe(BASE_MAX_TOOL_STEPS);
    expect(resolveMaxToolSteps(2)).toBe(MCP_MAX_TOOL_STEPS);

    const userTurn: UIMessage[] = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'analyze' }] },
    ];
    expect(computeRemainingStepBudget(userTurn, 0)).toBe(5);
    expect(computeRemainingStepBudget(userTurn, 3)).toBe(8);

    // Continuing an assistant message that already consumed 3 steps -> remaining budget = 8 - 3 = 5
    const resumedTurn: UIMessage[] = [
      ...userTurn,
      {
        id: 'a1',
        role: 'assistant',
        parts: [{ type: 'step-start' }, { type: 'step-start' }, { type: 'step-start' }],
      },
    ];
    expect(computeRemainingStepBudget(resumedTurn, 3)).toBe(5);

    // Client onToolCall whitelist: rejects dynamic tools AND any mcp__* tool name
    expect(shouldClientHandleToolCall({ toolName: 'drawHorizontalLine', dynamic: false })).toBe(
      true,
    );
    expect(shouldClientHandleToolCall({ toolName: 'runBacktest' })).toBe(true);
    expect(
      shouldClientHandleToolCall({ toolName: 'mcp__news__get_crypto_news', dynamic: true }),
    ).toBe(false);
    expect(
      shouldClientHandleToolCall({ toolName: 'mcp__news__get_crypto_news', dynamic: false }),
    ).toBe(false);
  });
});
