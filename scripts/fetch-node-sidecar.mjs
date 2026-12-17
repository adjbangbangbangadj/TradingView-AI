import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

/**
 * On-demand Node.js LTS sidecar fetcher for Tauri production installer builds.
 * Downloads official `node.exe` into `src-tauri/binaries/` (which is gitignored so binaries
 * are NEVER committed to the repository). During `tauri:dev` or if not fetched yet, the
 * desktop host automatically falls back to `node` on system PATH.
 */
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binariesDir = path.join(projectRoot, 'src-tauri', 'binaries');
const version = (process.env.NODE_SIDECAR_VERSION || 'v22.16.0').replace(/^v?/, 'v');

async function main() {
  if (process.platform !== 'win32') {
    console.log(
      `[SIDECAR] Current platform is ${process.platform}. Place your target triple Node binary in src-tauri/binaries/ before "tauri build" (or rely on system node fallback).`,
    );
    return;
  }

  const arch = process.arch === 'arm64' ? 'win-arm64' : 'win-x64';
  const triple =
    process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  const url = `https://nodejs.org/dist/${version}/${arch}/node.exe`;
  const dest = path.join(binariesDir, `node-${triple}.exe`);
  const plainDest = path.join(binariesDir, 'node.exe');

  fs.mkdirSync(binariesDir, { recursive: true });
  console.log(`[SIDECAR] Downloading ${url} -> ${path.relative(projectRoot, dest)} ...`);

  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download Node sidecar (HTTP ${res.status}) from ${url}`);
  }

  await pipeline(res.body, fs.createWriteStream(dest));
  fs.copyFileSync(dest, plainDest);
  console.log('[SIDECAR] Node LTS sidecar downloaded successfully (gitignored).');
}

main().catch((err) => {
  console.error('[SIDECAR] Error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
