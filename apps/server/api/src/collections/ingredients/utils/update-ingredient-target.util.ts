import { persistQuoteGroupDisposition } from '@api/helpers/utils/credits/persist-quote-group-completion.util';
import { persistSubmissionFailure } from '@api/helpers/utils/credits/persist-submission-failure.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/** Keep single-asset billing transitions atomic. Bulk callers that need
 * attribution must use the write's own result, never the candidate list. */
export const updateIngredientTarget = traced(
  'updateIngredientTarget',
  async (
    prisma: PrismaService,
    {
      where,
      id,
      organizationId,
      data,
      isFailureConfirmed,
      returnIds,
    }: {
      where: Prisma.IngredientWhereInput;
      id?: string;
      organizationId: string | null;
      data: Prisma.IngredientUpdateManyMutationInput;
      isFailureConfirmed: boolean;
      returnIds?: boolean;
    },
  ) => {
    const ownedWhere = {
      ...where,
      ...(id ? { AND: [where], id } : {}),
      organizationId,
      isDeleted: where.isDeleted ?? false,
    };
    const completed =
      (await persistQuoteGroupDisposition(
        prisma,
        ownedWhere,
        data,
        isFailureConfirmed,
      )) ??
      (await persistSubmissionFailure(
        prisma,
        ownedWhere,
        data,
        isFailureConfirmed,
      ));
    if (completed) {
      return {
        count: completed.count,
        ids:
          completed.count === 1 && typeof ownedWhere.id === 'string'
            ? [ownedWhere.id]
            : [],
      };
    }

    const match = { AND: [where], ...(id ? { id } : {}) };
    if (returnIds) {
      const rows = await prisma.ingredient.updateManyAndReturn({
        where: {
          ...match,
          organizationId,
          isDeleted: where.isDeleted ?? false,
        },
        data,
        select: { id: true },
      });
      return { count: rows.length, ids: rows.map((row) => row.id) };
    }
    const { count } = await prisma.ingredient.updateMany({
      where: { ...match, organizationId, isDeleted: where.isDeleted ?? false },
      data,
    });
    return { count, ids: [] };
  },
);
