import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
// The existing Windows workflow invokes build and verify:standalone separately.
const windowsCI = process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true';
if (process.argv.includes('--ci-only') && !windowsCI) process.exit(0);
const verifyOnly = process.argv.includes('--verify-only');
const stage = verifyOnly && process.argv[3] && !process.argv[3].startsWith('--')
  ? resolve(process.argv[3])
  : join(root, 'src-tauri', 'standalone-dist');
const runtime = join(stage, 'mt5-runtime');
const python = join(runtime, 'python.exe');
const worker = join(stage, 'scripts', 'mt5_quotes.py');

function run(exe, args, options = {}) {
  const result = spawnSync(exe, args, {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120_000, ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || 'MT5 dependency check failed');
  }
  return result.stdout.trim();
}

function ciPython() {
  // Prefer a standard x64 interpreter already present in the hosted runner tool cache.
  const cache = join(process.env.RUNNER_TOOL_CACHE, 'Python');
  const candidates = existsSync(cache) ? readdirSync(cache)
    .filter(v => /^3\.(12|13|14)\.\d+$/.test(v))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map(v => join(cache, v, 'x64', 'python.exe')) : [];
  const base = candidates.find(p => existsSync(p)) || 'python';
  const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'mt5-builder-'));
  run(base, ['-I', '-m', 'venv', temp]);
  const builder = join(temp, 'Scripts', 'python.exe');
  console.log(run(builder, ['-I', '-m', 'pip', 'install', '--only-binary=:all:',
    'numpy==2.3.5', 'MetaTrader5==5.0.6231'], { timeout: 300_000 }));
  return builder;
}

function verify() {
  // Intentionally exclude system Python, project settings and terminal credentials.
  const { SystemRoot, TEMP, TMP } = process.env;
  const options = {
    cwd: stage, timeout: 30_000,
    env: { SystemRoot, TEMP, TMP, PATH: join(SystemRoot, 'System32') },
  };
  const flags = ['-I', '-B', '-u', '-X', 'utf8'];
  const probe = [
    'import sys, json, pathlib, numpy, MetaTrader5 as mt',
    'base = pathlib.Path(sys.executable).resolve().parent',
    'assert all(pathlib.Path(p).resolve().is_relative_to(base) for p in sys.path), sys.path',
    'assert all(pathlib.Path(m.__file__).resolve().is_relative_to(base) for m in (mt, numpy))',
    'assert callable(mt.copy_rates_from_pos) and callable(mt.symbol_info_tick)',
    'assert int(numpy.arange(4).sum()) == 6',
    'print(json.dumps(dict(python=sys.version.split()[0], numpy=numpy.__version__, MetaTrader5=mt.__version__)))',
  ].join('\n');
  const actual = JSON.parse(run(python, [...flags, '-c', probe], options));
  const expected = JSON.parse(readFileSync(join(runtime, 'versions.json'), 'utf8'));
  for (const [name, version] of Object.entries(expected)) {
    if (actual[name] !== version) throw new Error('Unexpected version of ' + name);
  }

  // This symbol is rejected before initialize(). Test the actual private pipe without login.
  const input = JSON.stringify({ id: 1, symbol: '', timeframe: '1m', limit: 1 }) + '\n';
  const reply = JSON.parse(run(python, [...flags, worker], { ...options, input }));
  if (reply.id !== 1 || reply.error !== 'symbol') throw new Error('MT5 pipe test failed');
  console.log('[MT5] Private runtime and quote worker verified', actual);
}

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Local MT5 desktop builds require Windows x64');
}
if (!existsSync(join(stage, 'server.js')) || resolve(realpathSync(stage)) !== resolve(stage)) {
  throw new Error('Expected standalone-dist from the Next build');
}
if (!verifyOnly) {
  // Next standalone tracing can copy project .env files. Never ship these with the installer.
  for (const entry of readdirSync(stage, { withFileTypes: true })) {
    if (entry.isFile() && /^\.env(?:\.|$)/i.test(entry.name)) unlinkSync(join(stage, entry.name));
  }
  const venv = join(root, '.venv-mt5', 'Scripts', 'python.exe');
  const builder = process.env.MT5_BUILD_PYTHON || (windowsCI ? ciPython() : existsSync(venv) ? venv : 'python');
  console.log(run(builder, ['-I', '-B', join(root, 'scripts', 'stage_mt5_runtime.py')]));
}
verify();
