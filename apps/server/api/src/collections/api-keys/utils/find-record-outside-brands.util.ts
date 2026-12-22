import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';

export type RecordOutsideBrands = 'Ingredient' | 'Post';

/** Ids per query, so a very large request is read in full, not cut off. */
const RECORD_LOOKUP_BATCH_SIZE = 1000;

/**
 * The first post or ingredient among `ids` that the organization holds outside
 * `allowedBrandIds`. Deleted rows count, since restore routes name them.
 */
export const findRecordOutsideBrands = traced(
  'findRecordOutsideBrands',
  async (
    prisma: Pick<PrismaService, 'ingredient' | 'post'>,
    organizationId: string,
    allowedBrandIds: readonly string[],
    ids: readonly string[],
  ): Promise<RecordOutsideBrands | null> => {
    for (let start = 0; start < ids.length; start += RECORD_LOOKUP_BATCH_SIZE) {
      const named = {
        id: { in: ids.slice(start, start + RECORD_LOOKUP_BATCH_SIZE) },
        OR: [{ isDeleted: false }, { isDeleted: true }],
        organizationId,
      };

      const [post, ingredient] = await Promise.all([
        prisma.post.findFirst({
          select: { id: true },
          where: { ...named, brandId: { notIn: [...allowedBrandIds] } },
        }),
        prisma.ingredient.findFirst({
          select: { id: true },
          where: {
            ...named,
            brandId: { not: null, notIn: [...allowedBrandIds] },
          },
        }),
      ]);

      if (post) {
        return 'Post';
      }
      if (ingredient) {
        return 'Ingredient';
      }
    }

    return null;
  },
);
