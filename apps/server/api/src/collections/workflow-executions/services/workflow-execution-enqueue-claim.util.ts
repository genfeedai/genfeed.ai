import { readOptionalNumber } from '@api/collections/workflow-executions/services/workflow-execution-runtime.util';
import { retryAbortedTransaction } from '@api/collections/workflows/utils/serializable-retry.util';
import { scopedWhere } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { toPrismaJson, WorkflowExecutionStatus } from '@genfeedai/prisma';
import { readRecordCopy } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';

// Submits of one idempotency key share a run. `result.enqueueClaims` counts
// those that queued it or are still queueing it, and a failed enqueue may fail
// the run only at zero.

/** A run no submit has queued or is queueing, and no worker has started. */
export const UNQUEUED_EXECUTION_FILTER = {
  result: { equals: 0, path: ['enqueueClaims'] },
  status: WorkflowExecutionStatus.PENDING,
};

/**
 * Adds to the run's count. Under repeatable read, a write to the row by anyone
 * else since the read aborts the transaction, which then runs again.
 */
const changeEnqueueClaims = (
  prisma: PrismaService,
  executionId: string,
  organizationId: string,
  change: 1 | -1,
): Promise<void> =>
  retryAbortedTransaction(() =>
    prisma.$transaction(
      async (tx) => {
        const where = scopedWhere(organizationId, { id: executionId });
        const run = await tx.workflowExecution.findFirst({
          select: { result: true },
          where,
        });
        if (!run) return;
        const result = readRecordCopy(run.result);
        const claims = readOptionalNumber(result.enqueueClaims) ?? 0;
        await tx.workflowExecution.updateMany({
          data: {
            result: toPrismaJson({
              ...result,
              enqueueClaims: Math.max(claims + change, 0),
            }),
          },
          where,
        });
      },
      { isolationLevel: 'RepeatableRead' },
    ),
  );

export const claimEnqueue = traced(
  'claimEnqueue',
  (
    prisma: PrismaService,
    executionId: string,
    organizationId: string,
  ): Promise<void> =>
    changeEnqueueClaims(prisma, executionId, organizationId, 1),
);

/** Takes a failed submit out of the count. A run without a key has none. */
export const releaseEnqueueClaim = traced(
  'releaseEnqueueClaim',
  (
    prisma: PrismaService,
    executionId: string,
    organizationId: string,
  ): Promise<void> =>
    changeEnqueueClaims(prisma, executionId, organizationId, -1),
);
