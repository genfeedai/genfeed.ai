import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { settleReportedUsage } from '@api/helpers/utils/credits/usage-settlement.util';
import { assertWorkflowFundingIdentity } from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import type {
  WorkflowExecutionGenerationBilling,
  WorkflowGenerationNodeAllocation,
} from '@genfeedai/contracts/interfaces/billing';
import { Prisma } from '@genfeedai/prisma';

interface WorkflowGenerationSettlementOperation {
  operationId: string;
  nodeId: string;
  actionId: string;
  billingMode: 'credits' | 'byok';
  phase: 'completed' | 'failed' | 'unsubmitted';
  credits: number;
  absorbedCredits?: number;
  billableProviderCostUsd: number | null;
  /** The delivered output; null when nothing was delivered. */
  ingredientId: string | null;
}

export interface WorkflowGenerationSettlement {
  actualAmount: number;
  operations: WorkflowGenerationSettlementOperation[];
}

export function workflowGenerationHoldAmount(
  plan: WorkflowExecutionGenerationBilling,
): Prisma.Decimal {
  return allocationHoldAmount(plan.manifest.allocations);
}

/** What the media steps of a run hold together. A customer key holds nothing. */
export function allocationHoldAmount(
  allocations: readonly WorkflowGenerationNodeAllocation[],
): Prisma.Decimal {
  return allocations.reduce(
    (amount, allocation) =>
      amount.plus(
        allocation.billingMode === 'credits'
          ? (allocation.quote?.credits ?? 0)
          : 0,
      ),
    new Prisma.Decimal(0),
  );
}

/** Refuses a run whose balance covers its media but not the lip-sync after it. */
export function assertWorkflowRunAffordable(
  allocations: readonly WorkflowGenerationNodeAllocation[],
  lipSyncCredits: number,
  availableCredits: number,
): void {
  const mediaCredits = allocationHoldAmount(allocations);
  const required = mediaCredits.plus(lipSyncCredits);
  if (required.lessThanOrEqualTo(availableCredits)) return;
  throw new BusinessLogicException(
    `Insufficient credits. This run needs about ${required} credits: ${mediaCredits} for images and video, and about ${lipSyncCredits} for lip-sync. You have ${new Prisma.Decimal(availableCredits).toDecimalPlaces(2)}. Nothing was generated or charged.`,
    { available: availableCredits, required: required.toNumber() },
    'INSUFFICIENT_CREDITS',
  );
}

/** Financial proof is immutable; mutable node results and library projections never enter settlement. */
export function calculateWorkflowGenerationSettlement(
  plan: WorkflowExecutionGenerationBilling,
): WorkflowGenerationSettlement | null {
  assertWorkflowFundingIdentity(plan);
  if (!workflowGenerationHoldAmount(plan).equals(plan.holdAmount))
    throw new BusinessLogicException(
      'Workflow hold amount differs from its frozen allocations',
    );
  if (!plan.dispatchClosed) return null;
  const operations: WorkflowGenerationSettlementOperation[] = [];
  let amount = new Prisma.Decimal(0);
  for (const allocation of plan.manifest.allocations) {
    const evidence = plan.operations.find(
      (item) => item.operationId === allocation.operationId,
    );
    if (
      !evidence ||
      !['completed', 'failed', 'unsubmitted'].includes(evidence.phase)
    )
      return null;
    if (
      evidence.phase !== 'completed' &&
      evidence.phase !== 'failed' &&
      evidence.phase !== 'unsubmitted'
    )
      return null;
    let credits = 0;
    let absorbedCredits: number | undefined;
    let billableProviderCostUsd: number | null =
      evidence.phase === 'completed' && allocation.billingMode === 'byok'
        ? null
        : 0;
    if (
      evidence.phase === 'completed' &&
      allocation.billingMode === 'credits'
    ) {
      if (!allocation.quote)
        throw new BusinessLogicException(
          'Workflow completed allocation has no frozen quote',
        );
      const { reportedUnits, ...quantities } = evidence.completion;
      const completion = settleReportedUsage(allocation.quote, quantities, [
        reportedUnits,
      ]);
      absorbedCredits = completion.absorbedCredits;
      if (completion.status === 'unresolved') return null;
      credits = completion.credits;
      billableProviderCostUsd = completion.billableProviderCostUsd;
      amount = amount.plus(credits);
    }
    operations.push({
      operationId: allocation.operationId,
      nodeId: allocation.nodeId,
      actionId: allocation.actionId,
      billingMode: allocation.billingMode,
      phase: evidence.phase,
      credits,
      ...(absorbedCredits ? { absorbedCredits } : {}),
      billableProviderCostUsd,
      ingredientId:
        evidence.phase === 'completed'
          ? (evidence.artifacts[0]?.ingredientId ?? null)
          : null,
    });
  }
  if (amount.greaterThan(plan.holdAmount))
    throw new BusinessLogicException(
      'Completed workflow units exceed their funding authorization',
    );
  return { actualAmount: amount.toNumber(), operations };
}

/** The one output a workflow charge paid for, or undefined for several. */
export function singleChargedWorkflowAsset(
  operations: readonly WorkflowGenerationSettlementOperation[],
): string | undefined {
  const charged = operations.filter((operation) => operation.credits > 0);
  return charged.length === 1
    ? (charged[0].ingredientId ?? undefined)
    : undefined;
}
