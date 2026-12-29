import { resolvePersonaBrandIds } from '@api/collections/personas/utils/persona-availability.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { PersonaAvailabilityFields } from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

export interface HandleCollisionParams {
  availability: PersonaAvailabilityFields;
  /** The element being edited, so it does not collide with itself. */
  excludeElementId?: string;
  excludePersonaId?: string;
  handle: string | null | undefined;
  organizationId: string;
  /** Null for a grant, which has no owning brand in the target organization. */
  owningBrandId: string | null;
}

const HOLDER_SELECT = {
  availabilityMode: true,
  availableBrandIds: true,
  brandId: true,
  label: true,
} as const;

/**
 * Live characters and Library elements of the organization that already hold
 * the handle. They share one handle namespace, so a handle is free only when
 * neither kind holds it in a brand the new owner would reach.
 */
const findHandleHolders = traced(
  'findHandleHolders',
  async (
    client: Pick<PrismaService, 'libraryElement' | 'persona'>,
    params: {
      excludeElementId?: string;
      excludePersonaId?: string;
      handle: string;
      organizationId: string;
    },
  ): Promise<Array<PersonaAvailabilityFields & { label: string }>> => {
    const [characters, elements] = await Promise.all([
      client.persona.findMany({
        select: HOLDER_SELECT,
        where: scopedWhere(params.organizationId, {
          handle: params.handle,
          ...(params.excludePersonaId
            ? { id: { not: params.excludePersonaId } }
            : {}),
        }),
      }),
      client.libraryElement.findMany({
        select: HOLDER_SELECT,
        where: scopedWhere(params.organizationId, {
          handle: params.handle,
          ...(params.excludeElementId
            ? { id: { not: params.excludeElementId } }
            : {}),
        }),
      }),
    ]);
    return [...characters, ...elements];
  },
);

/**
 * The brand and the character or element that already hold the handle in a
 * brand the new owner would reach. Null when the handle is free.
 */
export const findHandleConflict = traced(
  'findHandleConflict',
  async (
    client: Pick<
      PrismaService,
      'brand' | 'libraryElement' | 'persona' | 'personaGrant'
    >,
    params: HandleCollisionParams,
  ): Promise<{ brandLabel?: string; holderLabel?: string } | null> => {
    if (!params.handle) {
      return null;
    }
    const others = await findHandleHolders(client, {
      ...params,
      handle: params.handle,
    });
    // Characters granted into this organization occupy their handle in the
    // brands they were granted to (#6037).
    const grantedIn = await client.personaGrant.findMany({
      select: {
        availabilityMode: true,
        availableBrandIds: true,
        persona: { select: { label: true } },
      },
      where: {
        persona: {
          handle: params.handle,
          id: params.excludePersonaId
            ? { not: params.excludePersonaId }
            : undefined,
          isDeleted: false,
        },
        recipientOrganizationId: params.organizationId,
        revokedAt: null,
      },
    });
    if (others.length === 0 && grantedIn.length === 0) {
      return null;
    }

    const brands = await client.brand.findMany({
      select: { id: true, label: true },
      where: scopedWhere(params.organizationId),
    });
    const organizationBrandIds = brands.map((brand) => brand.id);
    const targetBrandIds = new Set([
      ...(params.owningBrandId ? [params.owningBrandId] : []),
      ...resolvePersonaBrandIds(
        { ...params.availability, brandId: params.owningBrandId },
        organizationBrandIds,
      ),
    ]);
    const holderLabelByBrandId = new Map(
      [
        ...others,
        ...grantedIn.map(({ persona, ...grant }) => ({
          ...grant,
          brandId: null,
          label: persona.label,
        })),
      ].flatMap((holder) =>
        resolvePersonaBrandIds(holder, organizationBrandIds).map(
          (brandId) => [brandId, holder.label] as const,
        ),
      ),
    );
    const conflictingBrandId = [...targetBrandIds].find((brandId) =>
      holderLabelByBrandId.has(brandId),
    );
    return conflictingBrandId
      ? {
          brandLabel: brands.find((brand) => brand.id === conflictingBrandId)
            ?.label,
          holderLabel: holderLabelByBrandId.get(conflictingBrandId),
        }
      : null;
  },
);
