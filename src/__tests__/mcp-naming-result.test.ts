import { describe, expect, it } from 'vitest';
import { chartTools } from '../lib/ai/tools';
import {
  isMcpToolName,
  MAX_TOOL_NAME_LEN,
  normalizeServerId,
  parseNamespacedToolName,
  toNamespacedToolName,
} from '../lib/mcp/naming';
import {
  formatMcpCallResult,
  MCP_MAX_RESULT_CHARS,
  MCP_TRUNCATED_MARKER,
} from '../lib/mcp/result';

describe('MCP tool namespace & collision guards', () => {
  it('builds mcp__<serverId>__<toolName> and round-trips parseNamespacedToolName', () => {
    const taken = new Set<string>();
    const name = toNamespacedToolName('news', 'get_crypto_news', taken);
    expect(name).toBe('mcp__news__get_crypto_news');
    expect(isMcpToolName(name)).toBe(true);
    expect(parseNamespacedToolName(name)).toEqual({
      serverId: 'news',
      toolName: 'get_crypto_news',
    });
  });

  it('sanitizes illegal characters, truncates >64 char names with hash, and deduplicates collisions', () => {
    const taken = new Set<string>();
    const n1 = toNamespacedToolName('alpha1', 'quote.fetch/latest$bar', taken);
    const n2 = toNamespacedToolName('alpha1', 'quote_fetch_latest_bar', taken);
    expect(n1).toBe('mcp__alpha1__quote_fetch_latest_bar');
    expect(n2).toBe('mcp__alpha1__quote_fetch_latest_bar_2');

    const veryLong = 'a_very_long_external_mcp_tool_name_that_exceeds_openai_sixty_four_char_limit_easily';
    const truncated = toNamespacedToolName('macro99', veryLong, taken);
    expect(truncated.length).toBeLessThanOrEqual(MAX_TOOL_NAME_LEN);
    expect(truncated.startsWith('mcp__macro99__')).toBe(true);

    // Different servers with identical tool names never collide
    const s1 = toNamespacedToolName('srv1', 'search', taken);
    const s2 = toNamespacedToolName('srv2', 'search', taken);
    expect(s1).not.toBe(s2);
  });

  it('never collides with built-in chart & sandbox tools and rejects malformed serverIds', () => {
    const builtinNames = new Set(Object.keys(chartTools));
    const taken = new Set<string>();
    for (const builtin of builtinNames) {
      const mcpName = toNamespacedToolName('ext', builtin, taken);
      expect(builtinNames.has(mcpName)).toBe(false);
    }

    expect(() => toNamespacedToolName('BAD__ID', 'tool')).toThrow();
    expect(() => toNamespacedToolName('123bad', 'tool')).toThrow();
    expect(parseNamespacedToolName('drawHorizontalLine')).toBeNull();
    expect(normalizeServerId('财经快讯 MCP!')).toMatch(/^[a-z][a-z0-9]{1,11}$/);
  });
});

describe('MCP CallToolResult formatting & 8,000-char truncation', () => {
  it('merges text blocks, replaces binary blobs with placeholders, and marks isError results', () => {
    const res = formatMcpCallResult({
      content: [
        { type: 'text', text: 'Headline 1: BTC ETF inflow' },
        { type: 'image', data: 'AAAA', mimeType: 'image/png' },
        { type: 'text', text: 'Key level: 45800' },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.truncated).toBe(false);
    expect(res.text).toContain('Headline 1: BTC ETF inflow');
    expect(res.text).toContain('[image omitted (image/png)]');
    expect(res.text).toContain('Key level: 45800');

    const errRes = formatMcpCallResult({
      isError: true,
      content: [{ type: 'text', text: 'Upstream rate limit' }],
    });
    expect(errRes.ok).toBe(false);
    expect(errRes.text).toBe('Upstream rate limit');
  });

  it('truncates responses exceeding 8,000 characters with explicit ...[truncated] marker', () => {
    const huge = 'X'.repeat(MCP_MAX_RESULT_CHARS + 2500);
    const res = formatMcpCallResult({
      content: [{ type: 'text', text: huge }],
    });
    expect(res.ok).toBe(true);
    expect(res.truncated).toBe(true);
    expect(res.text.endsWith(MCP_TRUNCATED_MARKER)).toBe(true);
    expect(res.text.length).toBe(MCP_MAX_RESULT_CHARS + MCP_TRUNCATED_MARKER.length);
    expect(res.preview.length).toBeLessThanOrEqual(301);
  });
});
