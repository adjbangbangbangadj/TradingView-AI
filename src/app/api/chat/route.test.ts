import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

describe('POST /api/chat', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns 400 on malformed JSON or missing required fields', async () => {
    const badJson = new Request('http://localhost/api/chat', { method: 'POST', body: '{' });
    expect((await POST(badJson)).status).toBe(400);

    const missingFields = new Request('http://localhost/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [] }),
    });
    expect((await POST(missingFields)).status).toBe(400);
  });

  it('never logs apiKey to console and redacts it on errors', async () => {
    const secret = 'sk-never-log-this-123456';
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const req = new Request('http://localhost/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages: [{ id: '1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }],
        profile: {
          baseUrl: 'ftp://invalid-scheme',
          apiKey: secret,
          modelId: 'gpt-4o-mini',
          temperature: 0.2,
        },
        personaPrompt: 'test',
        chartContext: '',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
    const bodyText = await res.text();
    expect(bodyText).not.toContain(secret);

    for (const spy of [logSpy, errSpy, warnSpy]) {
      const logged = spy.mock.calls.flat().map(String).join(' ');
      expect(logged).not.toContain(secret);
    }
  });

  it('sets zero-buffering SSE headers on streamed chat responses', async () => {
    const mockOpenAi = new Response(
      'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":null}]}\n\n' +
        'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n' +
        'data: [DONE]\n\n',
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockOpenAi);

    const req = new Request('http://localhost/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages: [{ id: '1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }],
        profile: {
          baseUrl: 'http://127.0.0.1:4999/v1',
          apiKey: 'test',
          modelId: 'm',
          temperature: 0.2,
        },
        personaPrompt: 'test',
        chartContext: '',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
  });
});
