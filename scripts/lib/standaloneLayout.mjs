import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

/**
 * Locate bundled `undici` directories inside a standalone bundle directory:
 * accepts both standard `<dir>/node_modules/undici` AND Turbopack external
 * hashed packages `<dir>/.next/node_modules/undici-*`.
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

const MAX_STANDALONE_BYTES = 350 * 1024 * 1024; // 350 MB hard ceiling (well under 32-bit NSIS 2 GB datablock limit)

function formatMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Audit a directory's total size, top subdirectories (up to depth 2), and top individual files.
 */
export function auditDirectorySize(rootDir, topN = 10) {
  let totalBytes = 0;
  let fileCount = 0;
  const bucketBytes = new Map();
  const files = [];

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const stat = fs.lstatSync(full);
      if (stat.isDirectory()) {
        walk(full);
      } else if (stat.isFile()) {
        const size = stat.size;
        totalBytes += size;
        fileCount += 1;
        const rel = path.relative(rootDir, full).replace(/\\/g, '/');
        files.push({ path: rel, bytes: size });

        const segs = rel.split('/');
        // Group at depth 2 for node_modules/.next (e.g. node_modules/next, .next/static), else depth 1
        const bucket =
          segs.length >= 2 && (segs[0] === 'node_modules' || segs[0] === '.next')
            ? `${segs[0]}/${segs[1]}`
            : segs[0];
        bucketBytes.set(bucket, (bucketBytes.get(bucket) ?? 0) + size);
      }
    }
  };

  walk(rootDir);

  const topEntries = [...bucketBytes.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([p, bytes]) => ({ path: p, bytes, size: formatMb(bytes) }));

  const topFiles = files
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, topN)
    .map((f) => ({ path: f.path, bytes: f.bytes, size: formatMb(f.bytes) }));

  return {
    rootDir,
    totalBytes,
    totalSize: formatMb(totalBytes),
    fileCount,
    topEntries,
    topFiles,
  };
}

/**
 * Copy a directory recursively, dereferencing symlinks/junctions so the resulting
 * standalone bundle is 100% self-contained and portable across Windows machines.
 * Explicitly blocks copying `src-tauri` or `.next/cache` into the destination.
 */
function copyDirDereference(srcDir, destDir, rootSrcDir = srcDir) {
  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    force: true,
    dereference: true,
    filter: (src) => {
      const rel = path.relative(rootSrcDir, src).replace(/\\/g, '/');
      if (!rel) return true;
      if (rel === 'src-tauri' || rel.startsWith('src-tauri/')) return false;
      if (rel === '.next/cache' || rel.startsWith('.next/cache/')) return false;
      if (rel === '.next/server/route-cache' || rel.startsWith('.next/server/route-cache/')) return false;
      return true;
    },
  });
}

/**
 * Recursively verify that a directory contains zero unresolved symlinks or Windows junctions
 * (which could otherwise be skipped by Tauri's WalkDir / NSIS packager).
 */
export function assertNoSymlinks(rootDir) {
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) {
        throw new Error(`Unresolved symlink/junction detected in standalone bundle: ${full}`);
      }
      if (stat.isDirectory()) {
        stack.push(full);
      }
    }
  }
}

/**
 * Prepare and/or verify the Next.js `output: 'standalone'` directory for both local execution
 * AND Tauri v2 Windows NSIS packaging:
 * 1. Copies `.next/static` -> `.next/standalone/.next/static`
 * 2. Copies `public/` -> `.next/standalone/public` (gracefully skipped if `public/` does not exist)
 * 3. Copies `scripts/standalone-entry.cjs` -> `.next/standalone/desktop-entry.cjs`
 * 4. Materializes `undici` (dereferencing any Windows Turbopack NTFS junctions)
 * 5. Mirrors the clean, junction-free bundle to `src-tauri/standalone-dist/` when `src-tauri/` exists
 *    so `tauri.conf.json` maps `"standalone-dist/": "standalone/"` directly without `../.next` parent
 *    or leading-dot source path quirks on Windows.
 */
export function prepareStandaloneBundle({ projectRoot, verifyOnly = false }) {
  const nextDir = path.join(projectRoot, '.next');
  const standaloneDir = path.join(nextDir, 'standalone');
  const serverJs = path.join(standaloneDir, 'server.js');
  const srcTauriDir = path.join(projectRoot, 'src-tauri');
  const tauriStageDir = fs.existsSync(srcTauriDir)
    ? path.join(srcTauriDir, 'standalone-dist')
    : null;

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
    // Remove any stale/forbidden directories before mirroring fresh build outputs
    for (const forbidden of [
      path.join(standaloneDir, 'src-tauri'),
      path.join(standaloneDir, '.next', 'cache'),
      path.join(standaloneDir, '.next', 'server', 'route-cache'),
    ]) {
      fs.rmSync(forbidden, { recursive: true, force: true });
    }
    fs.rmSync(destStaticDir, { recursive: true, force: true });
    copyDirDereference(srcStaticDir, destStaticDir);

    if (fs.existsSync(srcPublicDir)) {
      fs.rmSync(destPublicDir, { recursive: true, force: true });
      copyDirDereference(srcPublicDir, destPublicDir);
    }

    if (fs.existsSync(srcEntry)) {
      fs.copyFileSync(srcEntry, destEntry);
    }

    // Ensure undici is physically copied (not a broken junction) for both standard & Turbopack hashed paths
    const rootUndici = path.join(projectRoot, 'node_modules', 'undici');
    const standaloneUndici = path.join(standaloneDir, 'node_modules', 'undici');
    if (
      fs.existsSync(path.join(rootUndici, 'package.json')) &&
      !fs.existsSync(path.join(standaloneUndici, 'package.json'))
    ) {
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

    // Stage clean, dereferenced bundle inside `src-tauri/standalone-dist/` for Tauri NSIS bundler
    if (tauriStageDir) {
      fs.rmSync(tauriStageDir, { recursive: true, force: true });
      copyDirDereference(standaloneDir, tauriStageDir);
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

  // When src-tauri exists, verify the Tauri staged directory is also complete and 100% symlink-free
  if (tauriStageDir) {
    const stagedServerJs = path.join(tauriStageDir, 'server.js');
    const stagedStaticDir = path.join(tauriStageDir, '.next', 'static');
    if (!fs.existsSync(stagedServerJs)) {
      throw new Error(`Tauri staged standalone server.js missing at ${stagedServerJs}`);
    }
    if (!fs.existsSync(stagedStaticDir) || fs.readdirSync(stagedStaticDir).length === 0) {
      throw new Error(`Tauri staged .next/static missing or empty at ${stagedStaticDir}`);
    }
    if (findBundledUndiciPaths(tauriStageDir).length === 0) {
      throw new Error(`Tauri staged bundle missing "undici" at ${tauriStageDir}`);
    }
    if (fs.existsSync(path.join(tauriStageDir, 'src-tauri'))) {
      throw new Error(`Forbidden nested src-tauri/ directory found inside ${tauriStageDir}`);
    }
    if (fs.existsSync(path.join(tauriStageDir, '.next', 'cache'))) {
      throw new Error(`Forbidden .next/cache/ directory found inside ${tauriStageDir}`);
    }
    assertNoSymlinks(tauriStageDir);
  }

  // Size audit & 350 MB hard ceiling guard (prevents 32-bit makensis 2 GB datablock overflow)
  const auditTarget = tauriStageDir ?? standaloneDir;
  const sizeAudit = auditDirectorySize(auditTarget, 10);
  if (sizeAudit.totalBytes > MAX_STANDALONE_BYTES) {
    const offenders = sizeAudit.topEntries
      .map((e, i) => `  ${i + 1}. ${e.path}: ${e.size}`)
      .join('\n');
    throw new Error(
      `Standalone bundle exceeds 350 MB safety limit (${sizeAudit.totalSize} across ${sizeAudit.fileCount} files in ${auditTarget}).\nTop 10 largest entries:\n${offenders}`,
    );
  }

  const hasPublic = fs.existsSync(destPublicDir);
  const hasDesktopEntry = fs.existsSync(destEntry);

  return {
    ok: true,
    standaloneDir,
    tauriStageDir,
    serverJs,
    staticDir: destStaticDir,
    undiciPaths,
    hasPublic,
    hasDesktopEntry,
    sizeAudit,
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
