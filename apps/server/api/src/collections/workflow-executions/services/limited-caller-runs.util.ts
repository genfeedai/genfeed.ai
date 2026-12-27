import { buildCustomerExecutionWhere } from '@api/collections/workflow-executions/services/workflow-execution-query.util';
import type { Prisma } from '@genfeedai/prisma';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';

/**
 * Keeps other people's internal runs from a caller limited to some brands: a
 * tool call's run has no brand of its own but stores the tool's answer. Empty
 * for a caller without a brand limit.
 */
export function buildLimitedCallerRunWhere(
  organizationId: string,
  userId: string,
): Prisma.WorkflowExecutionWhereInput {
  return getBrandLimit()
    ? {
        AND: [
          {
            OR: [
              buildCustomerExecutionWhere(organizationId, { viewerId: userId }),
              { userId },
            ],
          },
        ],
      }
    : {};
}
