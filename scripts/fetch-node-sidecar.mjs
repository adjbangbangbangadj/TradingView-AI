import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

/**
 * On-demand Node.js LTS sidecar fetcher for Tauri v2 production builds (`externalBin: ["binaries/node"]`).
 * - Downloads official Windows `node.exe` (`v24.24.0` Krypton LTS by default, or `NODE_SIDECAR_VERSION`)
 *   into `src-tauri/binaries/node-<target-triple>.exe` (gitignored so binaries never pollute git).
 * - Strictly verifies HTTP 200 status, minimum binary size (>20 MB), and exact SHA256 against
 *   official `https://nodejs.org/dist/<version>/SHASUMS256.txt` before atomic rename.
 * - Skips download if an already-cached binary matches the official SHA256.
 */
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binariesDir = path.join(projectRoot, 'src-tauri', 'binaries');
const DEFAULT_NODE_LTS = 'v24.24.0';
const version = (process.env.NODE_SIDECAR_VERSION || DEFAULT_NODE_LTS).trim().replace(/^v?/, 'v');
const MIN_EXPECTED_BYTES = 20 * 1024 * 1024;

function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

async function fetchExpectedSha256(distBaseUrl, entryPath) {
  const shasumsUrl = `${distBaseUrl}/SHASUMS256.txt`;
  const res = await fetch(shasumsUrl, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    throw new Error(`Failed to fetch official SHASUMS256.txt (HTTP ${res.status}) from ${shasumsUrl}`);
  }
  const text = await res.text();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (match && match[2].trim() === entryPath) {
      return match[1].toLowerCase();
    }
  }
  throw new Error(`Could not find SHA256 entry for "${entryPath}" in ${shasumsUrl}`);
}

async function main() {
  if (process.platform !== 'win32') {
    console.log(
      `[SIDECAR] Current platform is ${process.platform}. Place your target-triple Node binary in src-tauri/binaries/ before "tauri build".`,
    );
    return;
  }

  const targetArch = (process.env.TAURI_ENV_ARCH || process.arch).toLowerCase();
  const isArm64 = targetArch === 'arm64' || targetArch === 'aarch64';
  const distFolder = isArm64 ? 'win-arm64' : 'win-x64';
  const triple = isArm64 ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  const entryPath = `${distFolder}/node.exe`;
  const distBaseUrl = `https://nodejs.org/dist/${version}`;
  const binaryUrl = `${distBaseUrl}/${entryPath}`;

  // Exact Tauri v2 `externalBin: ["binaries/node"]` filename convention:
  // `src-tauri/binaries/node-x86_64-pc-windows-msvc.exe`
  const destPath = path.join(binariesDir, `node-${triple}.exe`);
  const tempPath = `${destPath}.download`;

  fs.mkdirSync(binariesDir, { recursive: true });

  console.log(`[SIDECAR] Verifying official SHA256 for Node.js ${version} (${entryPath})...`);
  const expectedSha256 = await fetchExpectedSha256(distBaseUrl, entryPath);

  if (fs.existsSync(destPath)) {
    const existingSize = fs.statSync(destPath).size;
    if (existingSize >= MIN_EXPECTED_BYTES) {
      const existingSha256 = await computeFileSha256(destPath);
      if (existingSha256 === expectedSha256) {
        console.log(
          `[SIDECAR] Cached sidecar verified (${(existingSize / 1048576).toFixed(1)} MB, sha256=${expectedSha256.slice(0, 16)}...): ${path.relative(projectRoot, destPath)}`,
        );
        return;
      }
    }
    fs.rmSync(destPath, { force: true });
  }

  console.log(`[SIDECAR] Downloading ${binaryUrl} -> ${path.relative(projectRoot, destPath)} ...`);
  fs.rmSync(tempPath, { force: true });

  const res = await fetch(binaryUrl, { signal: AbortSignal.timeout(180_000) });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download Node sidecar (HTTP ${res.status}) from ${binaryUrl}`);
  }

  await pipeline(res.body, fs.createWriteStream(tempPath));

  const downloadedBytes = fs.statSync(tempPath).size;
  if (downloadedBytes < MIN_EXPECTED_BYTES) {
    fs.rmSync(tempPath, { force: true });
    throw new Error(
      `Downloaded Node sidecar looks truncated (${downloadedBytes} bytes < 20 MB minimum).`,
    );
  }

  const actualSha256 = await computeFileSha256(tempPath);
  if (actualSha256 !== expectedSha256) {
    fs.rmSync(tempPath, { force: true });
    throw new Error(
      `SHA256 mismatch for ${binaryUrl}: expected ${expectedSha256}, got ${actualSha256}`,
    );
  }

  fs.renameSync(tempPath, destPath);
  console.log(
    `[SIDECAR] Node ${version} sidecar ready (${(downloadedBytes / 1048576).toFixed(1)} MB, SHA256 verified): ${path.relative(projectRoot, destPath)}`,
  );
}

main().catch((err) => {
  console.error('[SIDECAR] Error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
