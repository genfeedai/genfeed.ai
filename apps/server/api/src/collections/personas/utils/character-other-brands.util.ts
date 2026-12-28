import { MERGED_INTO_KEY } from '@api/collections/personas/utils/persona-merge.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { PersonaAvailabilityMode } from '@genfeedai/contracts';
import type { PersonaAvailabilityFields } from '@genfeedai/contracts/interfaces';
import {
  getBrandLimit,
  runAcrossBrands,
} from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';

/** Looks for one record across every brand; only the yes or no comes back. */
async function existsAcrossBrands(
  find: () => Promise<{ id: string } | null>,
): Promise<boolean> {
  return (await runAcrossBrands(find)) !== null;
}

/**
 * Whether the character belongs to, or is available in, a brand the caller
 * cannot open. One open to all brands does as soon as there is such a brand.
 */
export const reachesOtherBrands = traced(
  'reachesOtherBrands',
  async (
    client: Pick<PrismaService, 'brand'>,
    organizationId: string,
    persona: PersonaAvailabilityFields,
  ): Promise<boolean> => {
    const limit = getBrandLimit();
    if (!limit) {
      return false;
    }
    const named = [
      ...(persona.brandId ? [persona.brandId] : []),
      ...(persona.availableBrandIds ?? []),
    ];
    if (named.some((brandId) => !limit.includes(brandId))) {
      return true;
    }
    return (
      persona.availabilityMode === PersonaAvailabilityMode.ALL_BRANDS &&
      (await existsAcrossBrands(() =>
        client.brand.findFirst({
          select: { id: true },
          where: scopedWhere(organizationId, { id: { notIn: [...limit] } }),
        }),
      ))
    );
  },
);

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
    return existsAcrossBrands(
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
  },
);
