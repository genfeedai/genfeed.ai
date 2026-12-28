import { MERGED_INTO_KEY } from '@api/collections/personas/utils/persona-merge.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { PersonaAvailabilityFields } from '@genfeedai/contracts/interfaces';
import {
  getBrandLimit,
  runAcrossBrands,
} from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';

/** Whether the character belongs to, or is available in, a brand the caller cannot open. */
export function reachesOtherBrands(
  persona: PersonaAvailabilityFields,
): boolean {
  const limit = getBrandLimit();
  return Boolean(
    limit &&
      [
        ...(persona.brandId ? [persona.brandId] : []),
        ...(persona.availableBrandIds ?? []),
      ].some((brandId) => !limit.includes(brandId)),
  );
}

/**
 * Whether anything in a brand the caller cannot open is linked to the
 * character, the trash included, because a merge would have to move that too.
 * Only the yes or no comes back; always no for a caller without a brand limit.
 */
export const isLinkedInOtherBrands = traced(
  'isLinkedInOtherBrands',
  async (
    client: Pick<PrismaService, 'persona'>,
    organizationId: string,
    personaId: string,
  ): Promise<boolean> => {
    const limit = getBrandLimit();
    if (!limit) {
      return false;
    }
    // Records without a brand are inside every limit, and `notIn` skips them.
    const elsewhere = { brandId: { notIn: [...limit] } };
    const found = await runAcrossBrands(
      async () =>
        (await client.persona.findFirst({
          select: { id: true },
          where: scopedWhere(organizationId, {
            id: personaId,
            OR: [
              { avatarIngredient: { is: elsewhere } },
              { credentials: { some: elsewhere } },
              { ingredients: { some: elsewhere } },
              { posts: { some: elsewhere } },
              { references: { some: { ingredient: { is: elsewhere } } } },
              { tags: { some: elsewhere } },
              { trainings: { some: elsewhere } },
              { voiceIngredient: { is: elsewhere } },
            ],
          }),
        })) ??
        // A character of another brand that was merged into this one before.
        (await client.persona.findFirst({
          select: { id: true },
          where: scopedWhere(organizationId, {
            ...elsewhere,
            config: { equals: personaId, path: [MERGED_INTO_KEY] },
            isDeleted: true,
          }),
        })),
    );
    return Boolean(found);
  },
);
