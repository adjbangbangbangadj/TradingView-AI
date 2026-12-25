import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { MarketProviderError, type MarketAdapter } from '../adapter';
import { isSymbol, TIMEFRAMES, type Candle, type Timeframe } from '../../types';

// Avoid activating the desktop terminal from a cross-site or LAN browser request.
export function isLocalMt5Request(req: Request): boolean {
  const host = req.headers.get('host') ?? new URL(req.url).host;
  const site = req.headers.get('sec-fetch-site');
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) &&
    (!site || site === 'same-origin' || site === 'none');
}

export interface Mt5Snapshot {
  bars: Candle[];
  tickTime: number;
  mode: 'Bid' | 'Last';
  digits: number;
  tradeDisabled?: boolean;
  terminalLive?: boolean;
}

function failure(code: string) {
  const messages: Record<string, string> = {
    symbol: 'MT5 没有这个品种，请输入终端中的完整代码（含后缀）',
    offline: '请先打开并登录本机 MT5 终端',
    clock: '无法校准 MT5 时间，请等待新报价或设置 MT5_OFFSET_MINUTES',
    empty: 'MT5 暂无该品种行情，请确认市场报价并重试',
    data: 'MT5 返回的 K 线无效',
  };
  return new MarketProviderError(code === 'symbol' ? 'INVALID_SYMBOL' : 'UPSTREAM_ERROR',
    messages[code] ?? (process.env.DESKTOP_HOST === '1'
      ? '无法启动内置 MT5 行情组件，请检查安装文件是否完整并确认 MT5 已登录'
      : '无法连接 MT5，请检查本机 Python 和 MetaTrader5 依赖'), 'mt5');
}

// A single private pipe per server worker. No network listener, credentials, or
// executable paths from the browser. The Python side serializes terminal calls.
function createWorker() {
  const proc = spawn(process.env.MT5_PYTHON || 'python', [
    '-I', '-B', '-u', '-X', 'utf8', join(process.cwd(), 'scripts', 'mt5_quotes.py'),
  ], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map<number, (snapshot?: Mt5Snapshot, error?: string) => void>();
  let sequence = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(idle);
    if (worker?.close === close) worker = undefined;
    for (const finish of pending.values()) finish();
    proc.kill();
  };
  proc.on('error', close);
  proc.on('exit', close);
  proc.stdin.on('error', close);
  createInterface({ input: proc.stdout }).on('line', line => {
    try {
      const response = JSON.parse(line);
      pending.get(response.id)?.(response, response.error);
    } catch { close(); }
  });
  function read(symbol: string, timeframe: Timeframe, limit: number, signal?: AbortSignal) {
    return new Promise<Mt5Snapshot>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      if (closed || pending.size >= 64) return reject(failure('offline'));
      clearTimeout(idle);
      const id = ++sequence;
      const timer = setTimeout(close, 10000);
      const abort = () => finish();
      const finish = (snapshot?: Mt5Snapshot, error?: string) => {
        pending.delete(id);
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (!pending.size && !closed) idle = setTimeout(close, 30000);
        if (signal?.aborted) reject(signal.reason);
        else if (!snapshot || error || !snapshot.bars?.length) reject(failure(error ?? 'worker'));
        else resolve(snapshot);
      };
      pending.set(id, finish);
      signal?.addEventListener('abort', abort, { once: true });
      proc.stdin.write(JSON.stringify({ id, symbol, timeframe, limit }) + '\n');
    });
  }
  return { read, close };
}

let worker: ReturnType<typeof createWorker> | undefined;

export async function readMt5(symbol: string, tf: Timeframe, limit: number, signal?: AbortSignal) {
  if (!isSymbol(symbol)) throw failure('symbol');
  if (process.platform !== 'win32') throw failure('offline');
  worker ??= createWorker();
  return worker.read(symbol, tf, limit, signal);
}

export const mt5Adapter: MarketAdapter = {
  capabilities: { providerId: 'mt5', market: 'mt5', supportedTimeframes: TIMEFRAMES, realtimeMode: 'poll' },
  async fetchKlines({ symbol, timeframe, limit, signal }) {
    return (await readMt5(symbol, timeframe, limit, signal)).bars;
  },
  async fetchTicker({ symbol, signal }) {
    const { bars } = await readMt5(symbol, '1d', 2, signal);
    const lastPrice = bars.at(-1)!.close;
    const previousClose = bars.at(-2)?.close;
    return { lastPrice, previousClose, displayName: symbol,
      priceChangePercent: previousClose ? (lastPrice / previousClose - 1) * 100 : null };
  },
};
