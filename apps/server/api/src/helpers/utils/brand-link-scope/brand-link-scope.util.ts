import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { traced } from '@libs/tracing/traced';

type LinkScopePrisma = Pick<PrismaService, 'brand' | 'organization'>;

/** The slugs a web link needs to open in the right organization and brand. */
export interface BrandLinkScope {
  brandSlug: string | null;
  organizationSlug: string | null;
}

/**
 * Slugs of an organization and one of its brands. A brand outside the
 * organization, or outside a brand-limited caller's reach, stays null.
 */
export const findBrandLinkScope = traced(
  'findBrandLinkScope',
  async (
    prisma: LinkScopePrisma,
    organizationId: string,
    brandId: string | null | undefined,
  ): Promise<BrandLinkScope> => {
    const [organization, brand] = await Promise.all([
      prisma.organization.findFirst({
        select: { slug: true },
        where: { id: organizationId, isDeleted: false },
      }),
      brandId
        ? prisma.brand.findFirst({
            select: { slug: true },
            where: scopedWhere(organizationId, { id: brandId }),
          })
        : null,
    ]);
    return {
      brandSlug: brand?.slug ?? null,
      organizationSlug: organization?.slug ?? null,
    };
  },
);

/** The link scope of a held release. A failed lookup never hides the hold. */
export const findReleaseLinkScope = traced(
  'findReleaseLinkScope',
  async (
    prisma: LinkScopePrisma,
    release: { brandId?: string | null; organizationId: string },
  ): Promise<BrandLinkScope> => {
    try {
      return await findBrandLinkScope(
        prisma,
        release.organizationId,
        release.brandId,
      );
    } catch {
      return { brandSlug: null, organizationSlug: null };
    }
  },
);
