import type { WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import type { WorkflowVisualNode } from '@api/collections/workflows/schemas/workflow.schema';
import { isCreditShortfallMessage } from '@api/collections/workflows/utils/workflow-retryable-error.util';
import { workflowExecutionGenerationBillingSchema } from '@api/helpers/utils/credits/workflow-generation-billing.schema';
import { isWorkflowMediaCompleted } from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { getActionDefinition } from '@genfeedai/actions';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';

const CLAIM = /workflowNodeClaim\./i;
const ABORTED = /25P02|current transaction is aborted/i;

export function isAvatarClaimAbort(run: WorkflowExecutionDocument): boolean {
  const error = run.error ?? '';
  return (
    run.status === WorkflowExecutionStatus.FAILED &&
    CLAIM.test(error) &&
    ABORTED.test(error) &&
    run.nodeResults.some((node) => node.nodeType === 'aiAvatarVideo')
  );
}

/**
 * Whether the run's funding was settled when it ended. A run has one hold for
 * its whole life, so closed funding refuses every step it would still start.
 * Runs without funding are never fenced.
 */
export function isWorkflowFundingClosed(
  run: Pick<WorkflowExecutionDocument, 'generationBilling'>,
): boolean {
  return (
    isRecord(run.generationBilling) &&
    run.generationBilling.dispatchClosed === true
  );
}

/**
 * A run that stopped only because the balance ran out, after all its media was
 * delivered and paid for. The step that stopped held nothing and reached no
 * provider, so it can start again once credits are added. Other steps may act
 * before they charge, so only a provider step qualifies, as in
 * `reopenRetryableFailedNodes`.
 */
function isStoppedForCredits(run: WorkflowExecutionDocument): boolean {
  if (!isCreditShortfallMessage(run.error ?? '')) return false;
  const plan = workflowExecutionGenerationBillingSchema.safeParse(
    run.generationBilling,
  );
  return (
    plan.success &&
    isProviderStep(run) &&
    isWorkflowMediaCompleted(plan.data) &&
    !plan.data.manifest.allocations.some(
      ({ nodeId }) => nodeId === run.failedNodeId,
    )
  );
}

function isProviderStep(run: WorkflowExecutionDocument): boolean {
  const stopped = run.nodeResults.find(
    ({ nodeId }) => nodeId === run.failedNodeId,
  );
  return (
    stopped !== undefined &&
    getActionDefinition(stopped.nodeType)?.completionMode ===
      'provider-callback'
  );
}

/**
 * A failed run can be resumed from the step that stopped it while its funding
 * is open or its media is all paid for and only credits were missing, or, when only the claim bookkeeping failed, by checking the results
 * it already saved, which starts no step.
 */
export function isWorkflowExecutionResumable(
  run: WorkflowExecutionDocument,
): boolean {
  return (
    run.status === WorkflowExecutionStatus.FAILED &&
    ((Boolean(run.failedNodeId) &&
      (!isWorkflowFundingClosed(run) || isStoppedForCredits(run))) ||
      isAvatarClaimAbort(run))
  );
}

// A late callback proves only its own output. Do not retry the graph, settle
// credits again or infer success from the number of callbacks received.
export const reconcileAvatarClaimAbort = traced(
  'reconcileAvatarClaimAbort',
  async (
    prisma: PrismaService,
    run: WorkflowExecutionDocument,
    nodes: Pick<WorkflowVisualNode, 'id' | 'type'>[],
  ): Promise<boolean> => {
    const results = new Map(run.nodeResults.map((row) => [row.nodeId, row]));
    if (
      !isAvatarClaimAbort(run) ||
      !nodes.length ||
      results.size !== nodes.length ||
      new Set(nodes.map((n) => n.id)).size !== nodes.length
    )
      return false;
    const evidence: Prisma.WorkflowExecutionWhereInput[] = [];
    for (const node of nodes) {
      const row = results.get(node.id);
      if (row?.status !== WorkflowExecutionStatus.COMPLETED) return false;
      if (node.type !== 'aiAvatarVideo') continue;
      const video = row.output?.video;
      if (
        row.nodeType !== node.type ||
        !isRecord(video) ||
        typeof video.id !== 'string' ||
        !video.id.trim()
      )
        return false;
      const videoId = { path: ['video', 'id'], equals: video.id };
      evidence.push({
        nodeResults: {
          some: {
            organizationId: run.organizationId,
            nodeId: node.id,
            nodeType: node.type,
            output: videoId,
          },
        },
        nodeClaims: {
          some: {
            organizationId: run.organizationId,
            nodeId: node.id,
            status: 'completed',
            output: videoId,
          },
        },
      });
    }
    if (!evidence.length) return false;
    const now = new Date();
    const transition = await prisma.workflowExecution.updateMany({
      where: {
        id: run.id,
        organizationId: run.organizationId,
        workflowVersionId: run.workflowVersionId,
        workflowId: run.workflowId,
        status: WorkflowExecutionStatus.FAILED,
        error: run.error,
        updatedAt: run.updatedAt,
        isDeleted: false,
        cancelRequestedAt: null,
        AND: evidence,
        nodeResults: {
          every: {
            organizationId: run.organizationId,
            status: WorkflowExecutionStatus.COMPLETED,
          },
        },
        nodeClaims: {
          every: { organizationId: run.organizationId, status: 'completed' },
        },
      },
      data: {
        completedAt: now,
        durationMs: run.startedAt ? now.getTime() - run.startedAt.getTime() : 0,
        status: WorkflowExecutionStatus.COMPLETED,
        progress: 100,
        remainingDurationMs: 0,
        etaCurrentPhase: 'Completed',
        etaUpdatedAt: now,
        failedNodeId: null,
        error: null,
        failure: Prisma.DbNull,
        failureReason: null,
      },
    });
    return transition.count === 1;
  },
);
