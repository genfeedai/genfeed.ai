import type { PersonaDocument } from '@api/collections/personas/schemas/persona.schema';
import {
  isPersonaSharedAcrossBrands,
  resolvePersonaBrandIds,
} from '@api/collections/personas/utils/persona-availability.util';
import {
  loadOrderedReferenceIds,
  orderedReferenceIdsFromRow,
} from '@api/collections/personas/utils/persona-references.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { PersonaAvailabilityMode } from '@genfeedai/contracts';

/**
 * Adds `referenceIngredientIds`: every live reference image of each
 * character, primary first, in one query for the page.
 */
export async function withPersonaReferenceIngredientIds(
  prisma: PrismaService,
  docs: PersonaDocument[],
  organizationId: string,
): Promise<PersonaDocument[]> {
  const byPersona = await loadOrderedReferenceIds(
    prisma,
    organizationId,
    docs.map((doc) => doc.id),
  );
  return docs.map((doc) => ({
    ...doc,
    referenceIngredientIds:
      byPersona.get(doc.id) ??
      orderedReferenceIdsFromRow({
        avatarIngredientId: doc.avatarIngredientId ?? null,
      }),
  }));
}

/** Labels of the live brands that own `docs`, for docs without their brand. */
async function loadOwningBrandLabels(
  prisma: PrismaService,
  docs: PersonaDocument[],
  organizationId: string,
): Promise<Map<string, string>> {
  const brandIds = [
    ...new Set(
      docs.flatMap((doc) => (doc.brand || !doc.brandId ? [] : [doc.brandId])),
    ),
  ];
  if (brandIds.length === 0) {
    return new Map();
  }
  const brands = await prisma.brand.findMany({
    select: { id: true, label: true },
    take: brandIds.length,
    where: scopedWhere(organizationId, { id: { in: brandIds } }),
  });
  return new Map(brands.map((brand) => [brand.id, brand.label]));
}

/**
 * Adds the read-model summary: `isShared`, `availableBrandCount` (every
 * organization brand for `all brands`) and the owning brand's name, null when
 * the viewer cannot see that brand.
 */
export async function withPersonaAvailabilitySummary(
  prisma: PrismaService,
  docs: PersonaDocument[],
  organizationId: string,
): Promise<PersonaDocument[]> {
  let organizationBrandCount: number | null = null;
  for (const doc of docs) {
    if (doc.availabilityMode === PersonaAvailabilityMode.ALL_BRANDS) {
      organizationBrandCount ??= await prisma.brand.count({
        where: scopedWhere(organizationId),
      });
    }
  }
  const brandLabels = await loadOwningBrandLabels(prisma, docs, organizationId);
  return docs.map((doc) => ({
    ...doc,
    availableBrandCount:
      doc.availabilityMode === PersonaAvailabilityMode.ALL_BRANDS
        ? (organizationBrandCount ?? 0)
        : resolvePersonaBrandIds(doc, []).length,
    isShared: isPersonaSharedAcrossBrands(doc),
    owningBrandId: doc.brandId ?? null,
    owningBrandName:
      (doc.brand as { label?: string | null } | null | undefined)?.label ??
      brandLabels.get(doc.brandId ?? '') ??
      null,
  }));
}
