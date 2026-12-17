import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST as postChatRoute } from '@/app/api/chat/route';
import { POST as postMcpTestRoute } from '@/app/api/mcp/test/route';
import {
  validateRemoteMcpUrl,
  validateStdioRequestSecurity,
} from '../lib/mcp/guard';
import { collectMcpSecrets, describeMcpError, redactMcpSecrets } from '../lib/mcp/redact';
import { MCP_CLIENT_HEADER, MCP_CLIENT_HEADER_VALUE } from '../lib/mcp/types';

describe('MCP security guards (stdio gate, localhost CSRF/DNS-rebinding, private host toggle)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('blocks stdio with 403 STDIO_DISABLED when ENABLE_LOCAL_MCP is not true in both /api/mcp/test and /api/chat', async () => {
    vi.stubEnv('ENABLE_LOCAL_MCP', 'false');

    const testReq = new Request('http://127.0.0.1:3000/api/mcp/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Host: '127.0.0.1:3000',
        Origin: 'http://127.0.0.1:3000',
        [MCP_CLIENT_HEADER]: MCP_CLIENT_HEADER_VALUE,
      },
      body: JSON.stringify({
        server: {
          id: 'local1',
          name: 'Local Stdio',
          enabled: true,
          transport: 'stdio',
          command: 'node',
          args: ['-v'],
        },
      }),
    });
    const testRes = await postMcpTestRoute(testReq);
    expect(testRes.status).toBe(403);
    const testJson = (await testRes.json()) as { code?: string };
    expect(testJson.code).toBe('STDIO_DISABLED');

    const chatReq = new Request('http://127.0.0.1:3000/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Host: '127.0.0.1:3000',
        Origin: 'http://127.0.0.1:3000',
        [MCP_CLIENT_HEADER]: MCP_CLIENT_HEADER_VALUE,
      },
      body: JSON.stringify({
        messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }],
        profile: { baseUrl: 'http://127.0.0.1:4399/v1', modelId: 'm1', temperature: 0.2 },
        personaPrompt: 'test persona',
        mcpServers: [
          {
            config: {
              id: 'local1',
              name: 'Local Stdio',
              enabled: true,
              transport: 'stdio',
              command: 'node',
            },
            tools: [{ name: 'ping', inputSchema: { type: 'object', properties: {} }, enabled: true }],
          },
        ],
      }),
    });
    const chatRes = await postChatRoute(chatReq);
    expect(chatRes.status).toBe(403);
    const chatJson = (await chatRes.json()) as { code?: string };
    expect(chatJson.code).toBe('STDIO_DISABLED');
  });

  it('enforces Origin, loopback Host, and X-Chart-Studio-Client header when ENABLE_LOCAL_MCP=true', () => {
    const env = { ENABLE_LOCAL_MCP: 'true' };

    // Valid same-origin loopback request with custom header
    const validReq = new Request('http://127.0.0.1:3000/api/mcp/test', {
      method: 'POST',
      headers: {
        Host: '127.0.0.1:3000',
        Origin: 'http://127.0.0.1:3000',
        [MCP_CLIENT_HEADER]: MCP_CLIENT_HEADER_VALUE,
      },
    });
    expect(validateStdioRequestSecurity(validReq, env)).toEqual({ ok: true });

    // Missing custom CSRF header -> blocked
    const noHeaderReq = new Request('http://127.0.0.1:3000/api/mcp/test', {
      method: 'POST',
      headers: {
        Host: '127.0.0.1:3000',
        Origin: 'http://127.0.0.1:3000',
      },
    });
    expect(validateStdioRequestSecurity(noHeaderReq, env)).toMatchObject({
      ok: false,
      status: 403,
      code: 'CSRF_HEADER_MISSING',
    });

    // Cross-origin webpage attempting POST -> blocked
    const crossOriginReq = new Request('http://127.0.0.1:3000/api/mcp/test', {
      method: 'POST',
      headers: {
        Host: '127.0.0.1:3000',
        Origin: 'https://malicious.example',
        [MCP_CLIENT_HEADER]: MCP_CLIENT_HEADER_VALUE,
      },
    });
    expect(validateStdioRequestSecurity(crossOriginReq, env)).toMatchObject({
      ok: false,
      status: 403,
      code: 'CROSS_ORIGIN_BLOCKED',
    });

    // DNS rebinding non-loopback Host -> blocked
    const rebindReq = new Request('http://rebind.attacker.com:3000/api/mcp/test', {
      method: 'POST',
      headers: {
        Host: 'rebind.attacker.com:3000',
        Origin: 'http://rebind.attacker.com:3000',
        [MCP_CLIENT_HEADER]: MCP_CLIENT_HEADER_VALUE,
      },
    });
    expect(validateStdioRequestSecurity(rebindReq, env)).toMatchObject({
      ok: false,
      status: 403,
      code: 'NON_LOOPBACK_HOST',
    });
  });

  it('allows loopback/LAN remote MCP URLs by default and blocks them when blockPrivateHosts is enabled', () => {
    expect(validateRemoteMcpUrl('http://127.0.0.1:4410/mcp', { env: {} })).toEqual({ ok: true });
    expect(validateRemoteMcpUrl('http://192.168.1.20:8080/sse', { env: {} })).toEqual({ ok: true });
    expect(
      validateRemoteMcpUrl('http://127.0.0.1:4410/mcp', { blockPrivateHosts: true, env: {} }),
    ).toMatchObject({ ok: false, status: 403, code: 'PRIVATE_HOST_BLOCKED' });
    expect(
      validateRemoteMcpUrl('http://10.0.0.5:8080/mcp', {
        env: { MCP_BLOCK_PRIVATE_HOSTS: 'true' },
      }),
    ).toMatchObject({ ok: false, status: 403, code: 'PRIVATE_HOST_BLOCKED' });
    expect(
      validateRemoteMcpUrl('https://mcp.public-finance.example/v1', {
        blockPrivateHosts: true,
        env: {},
      }),
    ).toEqual({ ok: true });
  });
});

describe('MCP zero-log secret redaction', () => {
  afterEach(() => vi.restoreAllMocks());

  it('redacts Bearer tokens, custom headers, env secrets, and URL query tokens with zero console logs', async () => {
    const bearerSecret = 'mcp_live_secret_token_998877';
    const customHeaderSecret = 'custom_hdr_key_554433';
    const querySecret = 'url_query_tok_112233';

    const cfg = {
      id: 'news',
      name: 'News MCP',
      enabled: true,
      transport: 'streamable_http' as const,
      url: `http://127.0.0.1:1/mcp?api_key=${querySecret}`,
      headers: {
        Authorization: `Bearer ${bearerSecret}`,
        'X-Custom-Key': customHeaderSecret,
      },
      env: {
        PRIVATE_ENV_KEY: 'env_secret_776655',
      },
    };

    const secrets = collectMcpSecrets([cfg]);
    const rawMsg = `Failed connecting to ${cfg.url} with Bearer ${bearerSecret}, key=${customHeaderSecret}, env=env_secret_776655`;
    const clean = redactMcpSecrets(rawMsg, secrets);
    expect(clean).not.toContain(bearerSecret);
    expect(clean).not.toContain(customHeaderSecret);
    expect(clean).not.toContain(querySecret);
    expect(clean).not.toContain('env_secret_776655');
    expect(describeMcpError(new Error(rawMsg), [cfg])).not.toContain(bearerSecret);

    // Ensure /api/mcp/test logs nothing and leaks nothing on connection failure
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const req = new Request('http://127.0.0.1:3000/api/mcp/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ server: cfg }),
    });
    const res = await postMcpTestRoute(req);
    const bodyText = await res.text();

    expect(bodyText).not.toContain(bearerSecret);
    expect(bodyText).not.toContain(customHeaderSecret);
    expect(bodyText).not.toContain(querySecret);
    expect(logSpy).not.toHaveBeenCalled();
    expect(errSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });
});
