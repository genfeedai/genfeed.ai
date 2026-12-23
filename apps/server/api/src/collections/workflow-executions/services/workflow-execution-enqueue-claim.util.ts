import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { WorkflowExecutionStatus } from '@genfeedai/prisma';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';

// Submits of one idempotency key share a run. `result.enqueueClaims` counts
// those that queued it or are still queueing it. Each change is one statement,
// so the guarded failure below reads the count under the row lock.

/** A run no submit has queued or is queueing, and no worker has started. */
export const UNQUEUED_EXECUTION_FILTER = {
  result: { equals: 0, path: ['enqueueClaims'] },
  status: WorkflowExecutionStatus.PENDING,
};

export const claimEnqueue = traced(
  'claimEnqueue',
  async (
    prisma: PrismaService,
    executionId: string,
    organizationId: string,
  ): Promise<void> => {
    // sql-risk-audit: ignore raw-sql-review -- counts one submit on its own run; jsonb increment Prisma cannot express, every value is a bound parameter.
    await runHandledRawSql(
      'checked-records',
      () => prisma.$executeRaw`
      UPDATE workflow_executions
      SET result = jsonb_set(
        result,
        '{enqueueClaims}',
        to_jsonb(COALESCE((result ->> 'enqueueClaims')::int, 0) + 1)
      )
      WHERE id = ${executionId}
        AND "organizationId" = ${organizationId}
        AND "isDeleted" = false
    `,
    );
  },
);

/** Takes a failed submit out of the count. A run without a key has none. */
export const releaseEnqueueClaim = traced(
  'releaseEnqueueClaim',
  async (
    prisma: PrismaService,
    executionId: string,
    organizationId: string,
  ): Promise<void> => {
    // sql-risk-audit: ignore raw-sql-review -- takes one failed submit off its own run; jsonb decrement Prisma cannot express, every value is a bound parameter.
    await runHandledRawSql(
      'checked-records',
      () => prisma.$executeRaw`
      UPDATE workflow_executions
      SET result = jsonb_set(
        result,
        '{enqueueClaims}',
        to_jsonb(GREATEST(COALESCE((result ->> 'enqueueClaims')::int, 0) - 1, 0))
      )
      WHERE id = ${executionId}
        AND "organizationId" = ${organizationId}
        AND "isDeleted" = false
    `,
    );
  },
);
