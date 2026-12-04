/**
 * Progressive delay curve for durable provider polling fallback queues.
 *
 * Fast generations (images, short clips) often finish in seconds; a flat 15 s
 * cadence adds ~7.5 s average tail latency on completions. Starting tighter
 * and stepping up to the steady-state 15 s cadence catches fast completions
 * early without increasing steady-state load on long-running jobs.
 */
export const PROGRESSIVE_POLL_DELAY_CURVE_MS = [
  3_000, 5_000, 10_000, 15_000,
] as const;

export function getProgressivePollDelayMs(
  attempt: number,
  curve: readonly number[] = PROGRESSIVE_POLL_DELAY_CURVE_MS,
): number {
  const index = Math.max(0, Math.floor(attempt) - 1);
  return curve[Math.min(index, curve.length - 1)] ?? 15_000;
}

export function computeTotalPollWindowMs(
  maxAttempts: number,
  curve: readonly number[] = PROGRESSIVE_POLL_DELAY_CURVE_MS,
): number {
  let total = 0;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    total += getProgressivePollDelayMs(attempt, curve);
  }
  return total;
}
