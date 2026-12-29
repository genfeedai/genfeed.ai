import {
  BusinessLogicException,
  WorkflowFundingAdmissionClosedException,
} from '@api/exceptions/business-logic.exception';
import { workflowExecutionGenerationBillingSchema } from '@api/helpers/utils/credits/workflow-generation-billing.schema';
import {
  assertWorkflowDispatchOpen,
  assertWorkflowFundingIdentity,
  isWorkflowMediaCompleted,
  isWorkflowResumedAfterMedia,
} from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import { CreditReservationStatus } from '@genfeedai/contracts';
import {
  MEDIA_GENERATION_HOLD_TTL_MS,
  WORKFLOW_GENERATION_WORKLOAD_TYPE,
} from '@genfeedai/contracts/constants';
import type { WorkflowExecutionGenerationBilling } from '@genfeedai/contracts/interfaces/billing';
import { Prisma, toPrismaJson } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/** Admission, proof and closure serialize on the same tenant-scoped execution row. */
export async function lockWorkflowExecutionFunding(
  tx: Prisma.TransactionClient,
  executionId: string,
  organizationId: string,
): Promise<WorkflowExecutionGenerationBilling | null> {
  // Parallel claims already hold KEY SHARE through their execution FK.
  // Serialize funding writers without upgrading past sibling FK locks.
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "workflow_executions" WHERE "id" = ${executionId} AND "organizationId" = ${organizationId} AND "isDeleted" = false FOR NO KEY UPDATE`,
  );
  const execution = await tx.workflowExecution.findFirst({
    where: { id: executionId, organizationId, isDeleted: false },
    select: { generationBilling: true },
  });
  if (!execution)
    throw new BusinessLogicException('Workflow execution is unavailable');
  if (!execution.generationBilling) return null;
  const plan = workflowExecutionGenerationBillingSchema.parse(
    execution.generationBilling,
  );
  assertWorkflowFundingIdentity(plan);
  if (
    plan.manifest.executionId !== executionId ||
    plan.manifest.organizationId !== organizationId
  )
    throw new BusinessLogicException(
      'Workflow funding belongs to another execution',
    );
  return plan;
}

/** New paid execution paths must never treat a missing manifest as admission. */
export async function assertWorkflowExecutionAdmission(
  tx: Prisma.TransactionClient,
  executionId: string,
  organizationId: string,
): Promise<WorkflowExecutionGenerationBilling> {
  const funding = await lockWorkflowExecutionFunding(
    tx,
    executionId,
    organizationId,
  );
  if (!funding)
    throw new BusinessLogicException('Workflow generation funding is missing');
  // The settled hold paid for media only; the steps left hold their own credits.
  if (isWorkflowResumedAfterMedia(funding)) return funding;
  assertWorkflowDispatchOpen(funding);
  if (new Prisma.Decimal(funding.holdAmount).greaterThan(0)) {
    if (!funding.reservationId)
      throw new BusinessLogicException('Workflow generation hold is missing');
    const hold = await tx.creditReservation.findFirst({
      where: {
        id: funding.reservationId,
        organizationId,
        isDeleted: false,
        workloadType: WORKFLOW_GENERATION_WORKLOAD_TYPE,
        workloadId: executionId,
      },
      select: { amount: true, actorUserId: true, status: true, metadata: true },
    });
    if (
      !hold ||
      hold.status !== CreditReservationStatus.RESERVED ||
      hold.actorUserId !== funding.manifest.actorUserId ||
      !new Prisma.Decimal(hold.amount).equals(funding.holdAmount)
    )
      throw new BusinessLogicException(
        'Workflow generation hold cannot authorize dispatch',
      );
    const metadata = hold.metadata;
    if (
      !metadata ||
      typeof metadata !== 'object' ||
      Array.isArray(metadata) ||
      workflowExecutionGenerationBillingSchema.parse(metadata.workflowFunding)
        .manifestHash !== funding.manifestHash
    )
      throw new BusinessLogicException(
        'Workflow financial hold differs from its execution manifest',
      );
  }
  return funding;
}

/**
 * The funding of a run with a later deadline for starting its next steps, ready
 * to be saved. Refuses funding that is closed or whose hold is gone. Null for a
 * legacy run, which has no funding and so no deadline, and for a resumed run,
 * whose media is already paid for.
 */
export const renewWorkflowExecutionDeadline = traced(
  'renewWorkflowExecutionDeadline',
  async (
    tx: Prisma.TransactionClient,
    executionId: string,
    organizationId: string,
    now: Date,
  ): Promise<WorkflowExecutionGenerationBilling | null> => {
    const plan = await lockWorkflowExecutionFunding(
      tx,
      executionId,
      organizationId,
    );
    if (!plan || isWorkflowResumedAfterMedia(plan)) return null;
    const deadline = Math.max(
      Date.parse(plan.expiresAt),
      now.getTime() + MEDIA_GENERATION_HOLD_TTL_MS,
    );
    const renewed = { ...plan, expiresAt: new Date(deadline).toISOString() };
    assertWorkflowDispatchOpen(renewed, now);
    if (new Prisma.Decimal(plan.holdAmount).greaterThan(0)) {
      const hold = plan.reservationId
        ? await tx.creditReservation.findFirst({
            where: { id: plan.reservationId, organizationId, isDeleted: false },
            select: { status: true },
          })
        : null;
      if (hold?.status !== CreditReservationStatus.RESERVED)
        throw new WorkflowFundingAdmissionClosedException();
    }
    return renewed;
  },
);

/** The hold is already settled, so only the execution's copy changes. */
export const saveWorkflowResume = traced(
  'saveWorkflowResume',
  async (
    tx: Prisma.TransactionClient,
    { resumedAt: _resumedAt, ...plan }: WorkflowExecutionGenerationBilling,
    isResumed: boolean,
  ): Promise<void> => {
    const { executionId, organizationId } = plan.manifest;
    const saved = await tx.workflowExecution.updateMany({
      where: { id: executionId, isDeleted: false, organizationId },
      data: {
        generationBilling: toPrismaJson({
          ...plan,
          ...(isResumed ? { resumedAt: new Date().toISOString() } : {}),
        }),
      },
    });
    if (saved.count !== 1)
      throw new BusinessLogicException(
        'Workflow execution funding write failed',
      );
  },
);

/** Grants or takes back the permission of a settled run to start its last steps. */
export const recordWorkflowResume = traced(
  'recordWorkflowResume',
  async (
    tx: Prisma.TransactionClient,
    executionId: string,
    organizationId: string,
    isResumedByMember: boolean,
  ): Promise<void> => {
    const plan = await lockWorkflowExecutionFunding(
      tx,
      executionId,
      organizationId,
    );
    if (!plan?.dispatchClosed) return;
    const isResumed = isResumedByMember && isWorkflowMediaCompleted(plan);
    if (isResumed !== Boolean(plan.resumedAt))
      await saveWorkflowResume(tx, plan, isResumed);
  },
);
