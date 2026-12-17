/** Exponential backoff with an upper bound (no jitter -> deterministic & testable). */
export function backoffDelay(attempt: number, baseMs = 1000, maxMs = 30_000): number {
  if (attempt < 0 || !Number.isFinite(attempt)) return baseMs;
  return Math.min(maxMs, baseMs * 2 ** Math.floor(attempt));
}
