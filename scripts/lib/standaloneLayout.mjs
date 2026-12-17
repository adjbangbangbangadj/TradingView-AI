import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

/**
 * Locate bundled `undici` directories inside `.next/standalone`:
 * accepts both standard `.next/standalone/node_modules/undici` AND Turbopack external
 * hashed packages `.next/standalone/.next/node_modules/undici-*`.
 */
export function findBundledUndiciPaths(standaloneDir) {
  const found = [];
  const directPkg = path.join(standaloneDir, 'node_modules', 'undici', 'package.json');
  if (fs.existsSync(directPkg)) {
    found.push(path.dirname(directPkg));
  }

  const turboModulesDir = path.join(standaloneDir, '.next', 'node_modules');
  if (fs.existsSync(turboModulesDir)) {
    for (const entry of fs.readdirSync(turboModulesDir)) {
      if (entry === 'undici' || entry.startsWith('undici-')) {
        const pkgJson = path.join(turboModulesDir, entry, 'package.json');
        if (fs.existsSync(pkgJson)) {
          found.push(path.join(turboModulesDir, entry));
        }
      }
    }
  }
  return found;
}

/**
 * Copy a directory recursively, dereferencing symlinks/junctions so the resulting
 * `.next/standalone` bundle is 100% self-contained and portable across machines.
 */
function copyDirDereference(srcDir, destDir) {
  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    force: true,
    dereference: true,
  });
}

/**
 * Prepare and/or verify the Next.js `output: 'standalone'` directory for Tauri v2 packaging:
 * 1. Copies `.next/static` -> `.next/standalone/.next/static`
 * 2. Copies `public/` -> `.next/standalone/public` (gracefully skipped if `public/` does not exist)
 * 3. Copies `scripts/standalone-entry.cjs` -> `.next/standalone/desktop-entry.cjs`
 * 4. Ensures `undici` is physically materialized (dereferencing any Windows Turbopack junctions)
 *    for proxy-aware `/api/market/stream` WS/SSE relays.
 */
export function prepareStandaloneBundle({ projectRoot, verifyOnly = false }) {
  const nextDir = path.join(projectRoot, '.next');
  const standaloneDir = path.join(nextDir, 'standalone');
  const serverJs = path.join(standaloneDir, 'server.js');

  if (!fs.existsSync(serverJs)) {
    throw new Error(
      `Missing standalone server entry at ${serverJs}. Did "next build" run with output: 'standalone'?`,
    );
  }

  const srcStaticDir = path.join(nextDir, 'static');
  const destStaticDir = path.join(standaloneDir, '.next', 'static');
  const srcPublicDir = path.join(projectRoot, 'public');
  const destPublicDir = path.join(standaloneDir, 'public');
  const srcEntry = path.join(projectRoot, 'scripts', 'standalone-entry.cjs');
  const destEntry = path.join(standaloneDir, 'desktop-entry.cjs');

  if (!verifyOnly) {
    if (!fs.existsSync(srcStaticDir)) {
      throw new Error(`Missing .next/static directory at ${srcStaticDir}`);
    }
    copyDirDereference(srcStaticDir, destStaticDir);

    if (fs.existsSync(srcPublicDir)) {
      copyDirDereference(srcPublicDir, destPublicDir);
    }

    if (fs.existsSync(srcEntry)) {
      fs.copyFileSync(srcEntry, destEntry);
    }

    // Ensure undici is physically copied (not a broken junction) for both standard & Turbopack hashed paths
    const rootUndici = path.join(projectRoot, 'node_modules', 'undici');
    const standaloneUndici = path.join(standaloneDir, 'node_modules', 'undici');
    if (fs.existsSync(path.join(rootUndici, 'package.json')) && !fs.existsSync(path.join(standaloneUndici, 'package.json'))) {
      copyDirDereference(rootUndici, standaloneUndici);
    }

    const buildTurboModules = path.join(nextDir, 'node_modules');
    if (fs.existsSync(buildTurboModules)) {
      for (const entry of fs.readdirSync(buildTurboModules)) {
        if (entry === 'undici' || entry.startsWith('undici-')) {
          const target = path.join(standaloneDir, '.next', 'node_modules', entry);
          if (fs.existsSync(target)) {
            const stat = fs.lstatSync(target);
            if (stat.isSymbolicLink()) {
              fs.rmSync(target, { recursive: true, force: true });
              copyDirDereference(rootUndici, target);
            }
          } else if (fs.existsSync(path.join(rootUndici, 'package.json'))) {
            copyDirDereference(rootUndici, target);
          }
        }
      }
    }
  }

  if (!fs.existsSync(destStaticDir) || fs.readdirSync(destStaticDir).length === 0) {
    throw new Error(`Standalone static assets missing or empty at ${destStaticDir}`);
  }

  const undiciPaths = findBundledUndiciPaths(standaloneDir);
  if (undiciPaths.length === 0) {
    throw new Error(
      `Standalone bundle is missing "undici" under ${standaloneDir} (required by /api/market/stream proxy relays).`,
    );
  }

  const hasPublic = fs.existsSync(destPublicDir);
  const hasDesktopEntry = fs.existsSync(destEntry);

  return {
    ok: true,
    standaloneDir,
    serverJs,
    staticDir: destStaticDir,
    undiciPaths,
    hasPublic,
    hasDesktopEntry,
  };
}

/**
 * Allocate an available loopback TCP port on `127.0.0.1`.
 */
export function findFreeLoopbackPort(host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, host, () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

/**
 * Poll `GET /api/health` until `{ ok: true }` or `timeoutMs` elapses.
 */
export async function pollHealthUntilReady(
  healthUrl,
  { timeoutMs = 20_000, intervalMs = 200, fetchFn = globalThis.fetch } = {},
) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no response';

  while (Date.now() < deadline) {
    try {
      const res = await fetchFn(healthUrl, {
        cache: 'no-store',
        signal: AbortSignal.timeout(Math.min(2000, timeoutMs)),
      });
      if (res.ok) {
        const body = await res.json();
        if (body && body.ok === true) {
          return body;
        }
      }
      lastError = `HTTP ${res.status}`;
    } catch (e) {
      lastError = e && e.message ? e.message : String(e);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }

  throw new Error(`Timed out waiting for ${healthUrl} after ${timeoutMs}ms (last: ${lastError})`);
}
