import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

type GenerationCanceller = {
  cancelProcessingForExecution(input: {
    executionId: string;
    organizationId: string;
    userId?: string;
  }): Promise<unknown>;
};

/**
 * A stopped run must not leave its generations running at the provider.
 * Best effort: the run is already cancelled, so a failure here is logged and
 * never fails the stop.
 */
export const cancelStartedGenerations = traced(
  'cancelStartedGenerations',
  async (
    canceller: GenerationCanceller | undefined,
    logger: Pick<LoggerService, 'warn'>,
    run: {
      executionId: string;
      organizationId: string;
      userId?: string | null;
    },
  ): Promise<void> => {
    if (!canceller) return;
    try {
      await canceller.cancelProcessingForExecution({
        executionId: run.executionId,
        organizationId: run.organizationId,
        userId: run.userId ?? undefined,
      });
    } catch (error: unknown) {
      logger.warn('Stopping a run could not cancel its generations', {
        error: (error as Error)?.message,
        executionId: run.executionId,
      });
    }
  },
);
