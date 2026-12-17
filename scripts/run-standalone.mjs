import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findFreeLoopbackPort,
  pollHealthUntilReady,
  prepareStandaloneBundle,
} from './lib/standaloneLayout.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const smokeTest = process.argv.includes('--smoke-test');

function resolveNodeExecutable() {
  if (process.env.DESKTOP_NODE_PATH && fs.existsSync(process.env.DESKTOP_NODE_PATH)) {
    return process.env.DESKTOP_NODE_PATH;
  }
  const binariesDir = path.join(projectRoot, 'src-tauri', 'binaries');
  if (fs.existsSync(binariesDir)) {
    for (const file of fs.readdirSync(binariesDir)) {
      if (file.startsWith('node')) {
        const candidate = path.join(binariesDir, file);
        if (fs.statSync(candidate).isFile()) return candidate;
      }
    }
  }
  return process.execPath;
}

function killChildTree(child) {
  if (!child || !child.pid) return;
  try {
    if (child.stdin && !child.stdin.destroyed) {
      child.stdin.end();
    }
  } catch {
    // Ignore pipe close error
  }
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    // Process already exited
  }
}

async function main() {
  const report = prepareStandaloneBundle({ projectRoot, verifyOnly: true });
  const entryScript = report.hasDesktopEntry
    ? path.join(report.standaloneDir, 'desktop-entry.cjs')
    : report.serverJs;

  const port = process.env.PORT
    ? Number(process.env.PORT)
    : await findFreeLoopbackPort('127.0.0.1');

  const nodeBin = resolveNodeExecutable();

  // Inherit host environment (including HTTP_PROXY / HTTPS_PROXY / NO_PROXY) + desktop flags
  const childEnv = {
    ...process.env,
    NODE_ENV: 'production',
    HOSTNAME: '127.0.0.1',
    PORT: String(port),
    ENABLE_LOCAL_MCP: process.env.ENABLE_LOCAL_MCP ?? 'true',
    DESKTOP_HOST: '1',
    DESKTOP_WATCHDOG_STDIN: '1',
  };

  const child = spawn(nodeBin, [entryScript], {
    cwd: report.standaloneDir,
    env: childEnv,
    stdio: ['pipe', 'inherit', 'inherit'],
    windowsHide: true,
  });

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    killChildTree(child);
  };

  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });
  process.on('exit', cleanup);

  const baseUrl = `http://127.0.0.1:${port}`;
  const health = await pollHealthUntilReady(`${baseUrl}/api/health`, { timeoutMs: 20_000 });
  console.log(`[STANDALONE] Ready at ${baseUrl} -> health:`, JSON.stringify(health));

  if (smokeTest) {
    cleanup();
    console.log('[STANDALONE] Smoke test passed and child process tree terminated cleanly.');
    process.exit(0);
  }
}

main().catch((err) => {
  console.error('[STANDALONE] Startup failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
