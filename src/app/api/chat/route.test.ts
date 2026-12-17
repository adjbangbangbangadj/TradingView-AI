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
});
