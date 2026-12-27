import { workflowExecutionGenerationBillingSchema } from '@api/helpers/utils/credits/workflow-generation-billing.schema';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { CreditReservationStatus } from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';
import { z } from 'zod';

/**
 * An operation that may have reached its provider keeps the whole hold until
 * its outcome is proven. Nothing else reports that, so name what it waits on.
 */
export const reportUnsettledWorkflowHold = traced(
  'reportUnsettledWorkflowHold',
  async (
    prisma: PrismaService,
    logger: LoggerService,
    reservationId: string,
    executionId: string,
    organizationId: string,
  ): Promise<boolean> => {
    const hold = await prisma.creditReservation.findFirst({
      select: { amount: true, metadata: true },
      where: {
        id: reservationId,
        isDeleted: false,
        organizationId,
        status: CreditReservationStatus.RESERVED,
      },
    });
    if (!hold) return false;
    const metadata = z.record(z.string(), z.unknown()).parse(hold.metadata);
    const { operations } = workflowExecutionGenerationBillingSchema.parse(
      metadata.workflowFunding,
    );
    logger.warn('Workflow hold of a terminal execution cannot settle', {
      amount: Number(hold.amount),
      executionId,
      operations: operations.map(({ operationId, phase }) => ({
        operationId,
        phase,
      })),
      organizationId,
      reservationId,
    });
    return true;
  },
);
