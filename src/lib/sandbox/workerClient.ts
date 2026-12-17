import type { Candle } from '../types';
import type {
  SandboxRunIndicatorResponse,
  SandboxRunStrategyResponse,
} from './types';
import { SANDBOX_WORKER_SOURCE } from './workerSource';

export const DEFAULT_SANDBOX_TIMEOUT_MS = 2000;

interface PendingJob {
  resolve: (data: Record<string, unknown>) => void;
  timer: ReturnType<typeof setTimeout>;
  startedAt: number;
}

/**
 * Browser-only Web Worker sandbox client (SSR-safe).
 * Enforces a hard execution timeout (default 2000ms), terminates runaway workers immediately,
 * and recreates a fresh clean worker on the next job.
 */
export class SandboxWorkerClient {
  private worker: Worker | null = null;
  private blobUrl: string | null = null;
  private reqSeq = 0;
  private activeJob: { reqId: number; job: PendingJob } | null = null;
  private queue: Promise<void> = Promise.resolve();

  private ensureWorker(): Worker {
    if (typeof window === 'undefined' || typeof Worker === 'undefined') {
      throw new Error('Web Worker 沙箱仅可在浏览器客户端运行');
    }
    if (this.worker) return this.worker;

    if (!this.blobUrl) {
      const blob = new Blob([SANDBOX_WORKER_SOURCE], { type: 'application/javascript' });
      this.blobUrl = URL.createObjectURL(blob);
    }

    const w = new Worker(this.blobUrl);
    w.onmessage = (ev: MessageEvent) => {
      const data = ev.data as Record<string, unknown> | null;
      if (!data || !this.activeJob || data.reqId !== this.activeJob.reqId) return;
      const { job } = this.activeJob;
      this.activeJob = null;
      clearTimeout(job.timer);
      job.resolve(data);
    };
    w.onerror = (ev: ErrorEvent) => {
      const current = this.activeJob;
      this.activeJob = null;
      this.resetWorker();
      if (current) {
        clearTimeout(current.job.timer);
        current.job.resolve({
          ok: false,
          error: ev.message || '沙箱 Worker 运行异常',
          durationMs: Date.now() - current.job.startedAt,
        });
      }
    };
    this.worker = w;
    return w;
  }

  private resetWorker(): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore termination errors
      }
      this.worker = null;
    }
  }

  private dispatch(
    payload: Record<string, unknown>,
    timeoutMs = DEFAULT_SANDBOX_TIMEOUT_MS,
  ): Promise<Record<string, unknown>> {
    const run = async (): Promise<Record<string, unknown>> => {
      const startedAt = Date.now();
      let worker: Worker;
      try {
        worker = this.ensureWorker();
      } catch (e) {
        return { ok: false, error: (e as Error).message, durationMs: 0 };
      }

      const reqId = ++this.reqSeq;
      return new Promise<Record<string, unknown>>((resolve) => {
        const timer = setTimeout(() => {
          if (this.activeJob?.reqId !== reqId) return;
          this.activeJob = null;
          this.resetWorker();
          resolve({
            ok: false,
            error: `脚本执行超时（>${timeoutMs}ms），已强制终止 Worker（请检查是否存在死循环）`,
            timedOut: true,
            durationMs: Date.now() - startedAt,
          });
        }, timeoutMs);

        this.activeJob = { reqId, job: { resolve, timer, startedAt } };
        try {
          worker.postMessage({ ...payload, reqId });
        } catch (e) {
          clearTimeout(timer);
          this.activeJob = null;
          this.resetWorker();
          resolve({
            ok: false,
            error: `发送脚本至沙箱失败: ${(e as Error).message}`,
            durationMs: Date.now() - startedAt,
          });
        }
      });
    };

    const resultPromise = this.queue.then(run, run);
    this.queue = resultPromise.then(
      () => undefined,
      () => undefined,
    );
    return resultPromise;
  }

  async runIndicator(
    params: {
      code: string;
      candles: readonly Candle[];
      figureKeys: readonly string[];
    },
    timeoutMs = DEFAULT_SANDBOX_TIMEOUT_MS,
  ): Promise<SandboxRunIndicatorResponse> {
    const raw = await this.dispatch(
      {
        mode: 'indicator',
        code: params.code,
        candles: params.candles,
        figureKeys: params.figureKeys,
      },
      timeoutMs,
    );
    if (raw.ok === true) {
      return {
        ok: true,
        seriesByTs: (raw.seriesByTs ?? {}) as Record<number, Record<string, number | null>>,
        validBars: Number(raw.validBars ?? 0),
        latest: (raw.latest ?? {}) as Record<string, number | null>,
        durationMs: Number(raw.durationMs ?? 0),
      };
    }
    return {
      ok: false,
      error: String(raw.error ?? '指标脚本执行失败'),
      timedOut: Boolean(raw.timedOut),
      durationMs: Number(raw.durationMs ?? 0),
    };
  }

  async runStrategy(
    params: {
      code: string;
      candles: readonly Candle[];
    },
    timeoutMs = DEFAULT_SANDBOX_TIMEOUT_MS,
  ): Promise<SandboxRunStrategyResponse> {
    const raw = await this.dispatch(
      {
        mode: 'strategy',
        code: params.code,
        candles: params.candles,
      },
      timeoutMs,
    );
    if (raw.ok === true && Array.isArray(raw.signals)) {
      return {
        ok: true,
        signals: raw.signals as ('BUY' | 'SELL' | 'HOLD')[],
        durationMs: Number(raw.durationMs ?? 0),
      };
    }
    return {
      ok: false,
      error: String(raw.error ?? '策略脚本执行失败'),
      timedOut: Boolean(raw.timedOut),
      durationMs: Number(raw.durationMs ?? 0),
    };
  }

  dispose(): void {
    if (this.activeJob) {
      clearTimeout(this.activeJob.job.timer);
      this.activeJob = null;
    }
    this.resetWorker();
    if (this.blobUrl) {
      try {
        URL.revokeObjectURL(this.blobUrl);
      } catch {
        // Ignore revoke errors
      }
      this.blobUrl = null;
    }
  }
}

let sharedClient: SandboxWorkerClient | null = null;

export function getSandboxWorkerClient(): SandboxWorkerClient {
  if (!sharedClient) {
    sharedClient = new SandboxWorkerClient();
  }
  return sharedClient;
}
