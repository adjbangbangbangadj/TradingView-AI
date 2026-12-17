'use strict';

/**
 * Desktop standalone wrapper entry (`desktop-entry.cjs`).
 * When spawned by the Tauri desktop host (or `scripts/run-standalone.mjs`) with
 * `DESKTOP_WATCHDOG_STDIN=1`, closing/crashing the host breaks the piped stdin stream
 * and immediately terminates this Node server so orphaned `node.exe` processes never linger.
 */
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
