import { readWorkflowFalCompletionEvidence } from '@api/collections/credits/services/workflow-fal-completion-evidence.util';
import { workflowPredictionUnits } from '@api/helpers/utils/credits/replicate-usage.util';
import { workflowQuotedProvider } from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import type { WorkflowGenerationNodeAllocation } from '@genfeedai/contracts/interfaces/billing';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

export const workflowOutputProof = traced(
  'workflowOutputProof',
  async (
    tx: Prisma.TransactionClient,
    continuation: {
      id?: string;
      executionId: string;
      organizationId: string;
      ingredientId: string;
      provider: string;
      providerResult?: unknown;
    },
    allocation: WorkflowGenerationNodeAllocation,
    providerJobId?: string,
  ) => {
    // Another supplier's price settles on the quantities it was quoted for.
    const fal =
      continuation.provider === 'fal' &&
      workflowQuotedProvider(allocation) === 'fal'
        ? await readWorkflowFalCompletionEvidence(
            tx,
            { ...continuation, id: continuation.id ?? '' },
            allocation,
          )
        : undefined;
    return {
      artifacts: [
        {
          assetKey:
            fal?.assetKey ?? `workflow-generation/${continuation.ingredientId}`,
          ingredientId: continuation.ingredientId,
          role: 'primary' as const,
        },
      ],
      completion: fal?.completion ?? {
        ...allocation.dispatch.quantities,
        ...workflowPredictionUnits(
          continuation,
          allocation.quote,
          providerJobId,
        ),
        completedOutputs: 1,
        successfulRequests: 1,
      },
    };
  },
);
