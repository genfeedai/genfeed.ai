import { IngredientStatus } from '@genfeedai/contracts';

/**
 * A generation that settles as one of these has a result a person can use, so
 * the time it settled is the end of its run (#11704).
 */
const COMPLETED_STATUSES: ReadonlySet<string> = new Set([
  IngredientStatus.GENERATED,
  IngredientStatus.UPLOADED,
]);

/**
 * Adds `generationCompletedAt` to a write that moves a generation from
 * PROCESSING to a finished status, so every writer records the same moment and
 * the first report wins: a later write that finds the row already finished, or
 * one that carries its own time, is left alone.
 *
 * `createdAt` to `generationCompletedAt` is the whole run of a job: our queue,
 * the provider, any polling gap and our own post-processing.
 */
export function withGenerationCompletedAt<T extends Record<string, unknown>>(
  data: T,
  fromStatus: unknown,
  now: Date = new Date(),
): T {
  if (
    fromStatus !== IngredientStatus.PROCESSING ||
    typeof data.status !== 'string' ||
    !COMPLETED_STATUSES.has(data.status) ||
    Object.hasOwn(data, 'generationCompletedAt')
  ) {
    return data;
  }

  return { ...data, generationCompletedAt: now };
}
