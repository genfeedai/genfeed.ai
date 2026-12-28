import { AsyncLocalStorage } from 'node:async_hooks';
import { InsufficientCreditsException } from '@api/exceptions/business-logic.exception';

const activeRun = new AsyncLocalStorage<{
  refusal?: InsufficientCreditsException;
}>();

/**
 * Runs a workflow whose steps charge usage. The workflow engine keeps only an
 * error's text, so a step that was refused for lack of usage notes the refusal
 * with `noteUsageRefusal`, and the caller gets it back typed.
 */
export function withTypedUsageRefusal<Result>(
  run: () => Promise<Result>,
): Promise<Result> {
  const noted: { refusal?: InsufficientCreditsException } = {};
  return activeRun.run(noted, run).catch((error: unknown) => {
    throw noted.refusal ?? error;
  });
}

/** For the `catch` of a step inside `withTypedUsageRefusal`; throws again. */
export function noteUsageRefusal(error: unknown): never {
  const run = activeRun.getStore();
  if (run && error instanceof InsufficientCreditsException) run.refusal = error;
  throw error;
}
