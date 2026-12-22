import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';

// The claim on a pending review gate. Every caller has read the execution it
// names before claiming it.
const REVIEW_GATE_RESOLUTION_LEASE_MS = 5 * 60 * 1000;

export const claimReviewGate = traced(
  'claimReviewGate',
  async (
    prisma: PrismaService,
    executionId: string,
    nodeId: string,
    claimToken: string,
  ): Promise<boolean> => {
    const nowMs = Date.now();
    const expiresAtMs = nowMs + REVIEW_GATE_RESOLUTION_LEASE_MS;
    const resolutionClaim = JSON.stringify({ claimToken, expiresAtMs });
    // sql-risk-audit: ignore raw-sql-review -- takes the lease on a pending gate; jsonb update Prisma cannot express, every value is a bound parameter.
    const claimed = await runHandledRawSql(
      'checked-records',
      () => prisma.$executeRaw`
      UPDATE workflow_executions
      SET result = jsonb_set(
        result,
        '{metadata,pendingApproval,resolutionClaim}',
        ${resolutionClaim}::jsonb,
        true
      )
      WHERE id = ${executionId}
        AND status = 'RUNNING'::"WorkflowExecutionStatus"
        AND "completedAt" IS NULL
        AND result -> 'metadata' -> 'pendingApproval' ->> 'nodeId' = ${nodeId}
        AND COALESCE(
          (result -> 'metadata' -> 'pendingApproval' -> 'resolutionClaim' ->> 'expiresAtMs')::bigint,
          0
        ) <= ${nowMs}
    `,
    );
    return claimed === 1;
  },
);

export const completeReviewGateClaim = traced(
  'completeReviewGateClaim',
  async (
    prisma: PrismaService,
    executionId: string,
    nodeId: string,
    claimToken: string,
  ): Promise<boolean> => {
    // sql-risk-audit: ignore raw-sql-review -- clears the gate its caller claimed; jsonb update Prisma cannot express, every value is a bound parameter.
    const completed = await runHandledRawSql(
      'checked-records',
      () => prisma.$executeRaw`
      UPDATE workflow_executions
      SET result = jsonb_set(result, '{metadata,pendingApproval}', 'null'::jsonb)
      WHERE id = ${executionId}
        AND result -> 'metadata' -> 'pendingApproval' ->> 'nodeId' = ${nodeId}
        AND result -> 'metadata' -> 'pendingApproval' -> 'resolutionClaim' ->> 'claimToken' = ${claimToken}
    `,
    );
    return completed === 1;
  },
);

export const releaseReviewGateClaim = traced(
  'releaseReviewGateClaim',
  async (
    prisma: PrismaService,
    executionId: string,
    nodeId: string,
    claimToken: string,
  ): Promise<boolean> => {
    // sql-risk-audit: ignore raw-sql-review -- drops the lease its caller took; jsonb update Prisma cannot express, every value is a bound parameter.
    const released = await runHandledRawSql(
      'checked-records',
      () => prisma.$executeRaw`
      UPDATE workflow_executions
      SET result = jsonb_set(
        result,
        '{metadata,pendingApproval}',
        (result -> 'metadata' -> 'pendingApproval') - 'resolutionClaim',
        true
      )
      WHERE id = ${executionId}
        AND result -> 'metadata' -> 'pendingApproval' ->> 'nodeId' = ${nodeId}
        AND result -> 'metadata' -> 'pendingApproval' -> 'resolutionClaim' ->> 'claimToken' = ${claimToken}
    `,
    );
    return released === 1;
  },
);
