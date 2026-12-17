export interface StandaloneBundleReport {
  ok: boolean;
  standaloneDir: string;
  tauriStageDir: string | null;
  serverJs: string;
  staticDir: string;
  undiciPaths: string[];
  hasPublic: boolean;
  hasDesktopEntry: boolean;
}

export function findBundledUndiciPaths(standaloneDir: string): string[];

export function assertNoSymlinks(rootDir: string): void;

export function prepareStandaloneBundle(opts: {
  projectRoot: string;
  verifyOnly?: boolean;
}): StandaloneBundleReport;

export function findFreeLoopbackPort(host?: string): Promise<number>;

export function pollHealthUntilReady(
  healthUrl: string,
  opts?: {
    timeoutMs?: number;
    intervalMs?: number;
    fetchFn?: typeof fetch;
  },
): Promise<{ ok: boolean; mode?: string; localMcpEnabled?: boolean; timestamp?: number }>;
