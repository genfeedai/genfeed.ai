import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  AssetScope,
  BRAND_SHARED_MEDIA_CATEGORIES,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/** Scopes under which a brand's own work may use an asset as its source. */
export const BRAND_WORK_SCOPES = [AssetScope.USER, AssetScope.BRAND];

const SHARED_CATEGORIES: ReadonlySet<string> = new Set(
  BRAND_SHARED_MEDIA_CATEGORIES,
);

/**
 * Who sees new media nobody chose an access for: everyone with access to its
 * brand. Media without a brand has no team to share with, and a version of a
 * private asset stays private, so both keep the column default (`USER`).
 */
export function resolveDefaultMediaScope(input: {
  brandId?: string | null;
  category?: string | null;
  parentScope?: string | null;
}): AssetScope | undefined {
  if (!input.brandId || !SHARED_CATEGORIES.has(String(input.category))) {
    return undefined;
  }
  return input.parentScope === AssetScope.USER ? undefined : AssetScope.BRAND;
}

/** The access of new media nobody chose one for; a version follows its parent. */
export const resolveNewMediaScope = traced(
  'resolveNewMediaScope',
  async (
    prisma: Pick<PrismaService, 'ingredient'>,
    media: {
      brandId?: string | null;
      category?: string | null;
      organizationId?: string | null;
      parentId?: string | null;
    },
  ): Promise<AssetScope | undefined> => {
    const { brandId, category, organizationId, parentId } = media;
    const scope = resolveDefaultMediaScope({ brandId, category });
    if (!scope || !parentId || !organizationId) {
      return scope;
    }
    const parent = await prisma.ingredient.findFirst({
      select: { scope: true },
      where: scopedWhere(organizationId, { id: parentId }),
    });
    return resolveDefaultMediaScope({
      brandId,
      category,
      parentScope: parent?.scope,
    });
  },
);

/**
 * Leaves out the media a colleague kept to themselves: its preview is refused
 * to everyone else, so its tile would only ever show as broken. Media without a
 * recorded creator belongs to nobody and stays listed. A platform admin reading
 * another tenant (`isOperatorView`) sees every tile.
 */
export function buildVisibleMediaFilter(
  viewer: Pick<AuthenticatedUser, 'id' | 'userId'>,
  isOperatorView = false,
): Prisma.IngredientWhereInput {
  if (isOperatorView) {
    return {};
  }
  const viewerIds = [
    ...new Set([viewer.userId, viewer.id].filter((id) => Boolean(id))),
  ];
  return {
    OR: [
      { scope: { not: AssetScope.USER } },
      { category: { notIn: [...BRAND_SHARED_MEDIA_CATEGORIES] } },
      { userId: null },
      { userId: { in: viewerIds } },
    ],
  };
}
