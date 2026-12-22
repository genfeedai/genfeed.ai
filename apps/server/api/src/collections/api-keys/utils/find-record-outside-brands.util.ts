import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';

/** Ids per query, so a very large request is read in full, not cut off. */
export const RECORD_LOOKUP_BATCH_SIZE = 1000;

/**
 * The kind of the organization's post or ingredient among `ids` that belongs to
 * a brand outside `allowedBrandIds`. Records with no brand do not count;
 * soft-deleted ones do, since restore routes name them.
 */
export async function findRecordOutsideBrands(
  prisma: Pick<PrismaService, 'ingredient' | 'post'>,
  organizationId: string,
  allowedBrandIds: readonly string[],
  ids: readonly string[],
): Promise<'Ingredient' | 'Post' | null> {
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
    if (post) return 'Post';
    if (ingredient) return 'Ingredient';
  }
  return null;
}
