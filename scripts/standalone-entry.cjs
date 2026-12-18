'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Desktop standalone wrapper entry (`desktop-entry.cjs`).
 * 1. Clears stale Next.js runtime route/fetch caches before boot so in-place NSIS
 *    upgrades never serve cached HTML referencing old CSS/JS chunk hashes (404).
 * 2. When spawned by the Tauri desktop host (or `scripts/run-standalone.mjs`) with
 *    `DESKTOP_WATCHDOG_STDIN=1`, closing/crashing the host breaks the piped stdin stream
 *    and immediately terminates this Node server so orphaned `node.exe` processes never linger.
 */
for (const relCacheDir of [
  path.join('.next', 'server', 'route-cache'),
  path.join('.next', 'cache'),
]) {
  try {
    fs.rmSync(path.join(__dirname, relCacheDir), { recursive: true, force: true });
  } catch (_) {
    // Best-effort cleanup; ignore if directory does not exist or is locked
  }
}

if (process.env.DESKTOP_WATCHDOG_STDIN === '1' && process.stdin) {
  try {
    process.stdin.resume();
    process.stdin.on('end', () => process.exit(0));
    process.stdin.on('close', () => process.exit(0));
    process.stdin.on('error', () => process.exit(0));
  } catch (_) {
    // Ignore if stdin is unavailable
  }
}

require('./server.js');
