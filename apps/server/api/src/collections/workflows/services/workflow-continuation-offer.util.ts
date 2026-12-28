import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { type Prisma, WorkflowNodeContinuationStatus } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/**
 * Names the supplier the next submission goes to, before it is sent, so its
 * callback, poll and cost record find this step. Only a step no supplier has
 * accepted can move.
 */
export const bindContinuationToOffer = traced(
  'bindContinuationToOffer',
  async (
    prisma: PrismaService,
    offer: {
      continuationId: string;
      organizationId: string;
      provider: string;
      providerCostUsd: number | null;
    },
  ): Promise<void> => {
    const { continuationId, provider, providerCostUsd } = offer;
    await prisma.$transaction(async (transaction) => {
      const bound = await transaction.workflowNodeContinuation.updateMany({
        data: { provider },
        where: {
          externalId: null,
          id: continuationId,
          organizationId: offer.organizationId,
          status: WorkflowNodeContinuationStatus.PENDING_SUBMISSION,
        },
      });
      if (bound.count !== 1)
        throw new BusinessLogicException(
          'Workflow video step is no longer waiting to be submitted',
        );
      const cost = await transaction.mediaVendorCost.findFirst({
        select: { id: true, pricingSnapshot: true },
        where: {
          costEvidence: 'pending',
          isDeleted: false,
          organizationId: offer.organizationId,
          workflowOperationId: continuationId,
        },
      });
      if (!cost) return;
      await transaction.mediaVendorCost.updateMany({
        data: {
          pricingSnapshot: {
            ...(cost.pricingSnapshot as Prisma.JsonObject | null),
            isByok: false,
            pricingType: 'flat',
            providerCostUsd,
          },
          provider,
        },
        where: {
          id: cost.id,
          isDeleted: false,
          organizationId: offer.organizationId,
        },
      });
    });
  },
);
