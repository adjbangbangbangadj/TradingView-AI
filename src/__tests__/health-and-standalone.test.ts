import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as getHealthRoute } from '@/app/api/health/route';
import {
  findFreeLoopbackPort,
  pollHealthUntilReady,
  prepareStandaloneBundle,
} from '../../scripts/lib/standaloneLayout.mjs';

describe('/api/health & Next.js standalone desktop packaging layout', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.unstubAllEnvs();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns desktop/web mode and localMcpEnabled status from GET /api/health', async () => {
    vi.stubEnv('ENABLE_LOCAL_MCP', 'false');
    vi.stubEnv('DESKTOP_HOST', '');
    const res1 = await getHealthRoute();
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as {
      ok: boolean;
      mode: string;
      localMcpEnabled: boolean;
      timestamp: number;
    };
    expect(body1).toMatchObject({ ok: true, mode: 'web', localMcpEnabled: false });
    expect(typeof body1.timestamp).toBe('number');

    vi.stubEnv('ENABLE_LOCAL_MCP', 'true');
    vi.stubEnv('DESKTOP_HOST', '1');
    const res2 = await getHealthRoute();
    const body2 = (await res2.json()) as { ok: boolean; mode: string; localMcpEnabled: boolean };
    expect(body2).toMatchObject({ ok: true, mode: 'desktop', localMcpEnabled: true });
  });

  it('prepares standalone static assets, tolerates missing public/, and enforces undici presence', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chart-studio-standalone-'));
    tempDirs.push(root);

    const standaloneDir = path.join(root, '.next', 'standalone');
    const staticSrc = path.join(root, '.next', 'static', 'chunks');
    const scriptsDir = path.join(root, 'scripts');
    const undiciSrc = path.join(root, 'node_modules', 'undici');
    const srcTauriDir = path.join(root, 'src-tauri');

    fs.mkdirSync(standaloneDir, { recursive: true });
    fs.mkdirSync(staticSrc, { recursive: true });
    fs.mkdirSync(scriptsDir, { recursive: true });
    fs.mkdirSync(undiciSrc, { recursive: true });
    fs.mkdirSync(srcTauriDir, { recursive: true });

    fs.writeFileSync(path.join(standaloneDir, 'server.js'), '// standalone server');
    fs.writeFileSync(path.join(staticSrc, 'app.js'), 'console.log("chunk")');
    fs.writeFileSync(path.join(scriptsDir, 'standalone-entry.cjs'), 'require("./server.js")');
    fs.writeFileSync(
      path.join(undiciSrc, 'package.json'),
      JSON.stringify({ name: 'undici', version: '8.14.1' }),
    );

    const report = prepareStandaloneBundle({ projectRoot: root, verifyOnly: false });
    expect(report.ok).toBe(true);
    expect(report.hasPublic).toBe(false);
    expect(report.hasDesktopEntry).toBe(true);
    expect(
      fs.existsSync(path.join(standaloneDir, '.next', 'static', 'chunks', 'app.js')),
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(srcTauriDir, 'standalone-dist', '.next', 'static', 'chunks', 'app.js'),
      ),
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(srcTauriDir, 'standalone-dist', 'node_modules', 'undici', 'package.json'),
      ),
    ).toBe(true);
    expect(report.undiciPaths.length).toBeGreaterThanOrEqual(1);

    // Verify-only passes on the prepared bundle
    const verified = prepareStandaloneBundle({ projectRoot: root, verifyOnly: true });
    expect(verified.ok).toBe(true);

    // Removing undici causes verification to fail loudly
    fs.rmSync(path.join(standaloneDir, 'node_modules'), { recursive: true, force: true });
    expect(() => prepareStandaloneBundle({ projectRoot: root, verifyOnly: true })).toThrow(
      /undici/i,
    );
  });

  it('allocates a free loopback port and polls health readiness with timeout protection', async () => {
    const port = await findFreeLoopbackPort('127.0.0.1');
    expect(port).toBeGreaterThan(0);

    let attempts = 0;
    const ready = await pollHealthUntilReady('http://127.0.0.1:9999/api/health', {
      timeoutMs: 1000,
      intervalMs: 20,
      fetchFn: (async () => {
        attempts += 1;
        if (attempts < 3) throw new Error('ECONNREFUSED');
        return new Response(JSON.stringify({ ok: true, mode: 'desktop' }), { status: 200 });
      }) as typeof fetch,
    });
    expect(ready).toMatchObject({ ok: true, mode: 'desktop' });
    expect(attempts).toBe(3);

    await expect(
      pollHealthUntilReady('http://127.0.0.1:9999/api/health', {
        timeoutMs: 80,
        intervalMs: 20,
        fetchFn: (async () => {
          throw new Error('down');
        }) as typeof fetch,
      }),
    ).rejects.toThrow(/Timed out/);
  });
});
