import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { runAcrossBrands } from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';

export type RecordOutsideBrands =
  | 'Brand'
  | 'Credential'
  | 'Ingredient'
  | 'Post';

/** Ids per query, so a very large request is read in full, not cut off. */
const RECORD_LOOKUP_BATCH_SIZE = 1000;

/**
 * The kind of the first brand, post, connected account or ingredient among
 * `ids` that the organization holds outside `allowedBrandIds`. Deleted rows
 * count, since restore routes name them. Reads every brand: inside the caller's
 * own limit another brand's record would look like an unknown id.
 */
export const findRecordOutsideBrands = traced(
  'findRecordOutsideBrands',
  async (
    prisma: Pick<PrismaService, 'brand' | 'credential' | 'ingredient' | 'post'>,
    organizationId: string,
    allowedBrandIds: readonly string[],
    ids: readonly string[],
    /** Files of other brands the caller may name all the same. */
    usableIngredients?: Record<string, unknown>,
  ): Promise<RecordOutsideBrands | null> => {
    for (let start = 0; start < ids.length; start += RECORD_LOOKUP_BATCH_SIZE) {
      const batch = ids.slice(start, start + RECORD_LOOKUP_BATCH_SIZE);
      const named = {
        id: { in: batch },
        OR: [{ isDeleted: false }, { isDeleted: true }],
        organizationId,
      };

      const [brand, post, credential, ingredient] = await runAcrossBrands(() =>
        Promise.all([
          prisma.brand.findFirst({
            select: { id: true },
            where: { ...named, id: { in: batch, notIn: [...allowedBrandIds] } },
          }),
          prisma.post.findFirst({
            select: { id: true },
            where: { ...named, brandId: { notIn: [...allowedBrandIds] } },
          }),
          prisma.credential.findFirst({
            select: { id: true },
            where: {
              ...named,
              brandId: { not: null, notIn: [...allowedBrandIds] },
            },
          }),
          prisma.ingredient.findFirst({
            select: { id: true },
            where: {
              ...named,
              brandId: { not: null, notIn: [...allowedBrandIds] },
              NOT: usableIngredients,
            },
          }),
        ]),
      );

      if (brand) {
        return 'Brand';
      }
      if (post) {
        return 'Post';
      }
      if (credential) {
        return 'Credential';
      }
      if (ingredient) {
        return 'Ingredient';
      }
    }

    return null;
  },
);
