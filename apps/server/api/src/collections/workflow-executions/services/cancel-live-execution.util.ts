import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { completableRunFilter } from '@api/collections/workflow-executions/services/workflow-execution-enqueue-claim.util';
import { retryAbortedTransaction } from '@api/collections/workflows/utils/serializable-retry.util';
import { resolveBackgroundRunPurgeAt } from '@api/collections/workflows/workflow-execution-retention.contract';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { AgentFailureReason } from '@genfeedai/contracts';
import { WorkflowExecutionStatus } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

// The worker takes this same execution lock before it reserves or settles.
// Commit cancellation and release together, even if the worker has died.
export const cancelLiveExecution = traced(
  'cancelLiveExecution',
  async (
    prisma: PrismaService,
    credits: CreditsUtilsService | undefined,
    {
      executionId,
      organizationId,
      reason,
      retentionPolicy,
    }: {
      executionId: string;
      organizationId: string;
      /** Why it was stopped, when the caller knows. */
      reason?: AgentFailureReason;
      retentionPolicy: string | null;
    },
  ) => {
    const completedAt = new Date();
    const purgeAt = resolveBackgroundRunPurgeAt(retentionPolicy, {
      completedAt,
      isSuccess: false,
    });
    return retryAbortedTransaction(() =>
      prisma.$transaction(async (tx) => {
        const { count } = await tx.workflowExecution.updateMany({
          data: {
            completedAt,
            ...(reason ? { failureReason: reason } : {}),
            ...(purgeAt ? { purgeAt } : {}),
            status: WorkflowExecutionStatus.CANCELLED,
          },
          where: scopedWhere(organizationId, {
            id: executionId,
            ...completableRunFilter(),
          }),
        });
        if (count !== 1) return null;
        const publish = await credits?.releaseAgentRoundHolds(
          tx,
          organizationId,
          executionId,
        );
        return { publish };
      }),
    );
  },
);
