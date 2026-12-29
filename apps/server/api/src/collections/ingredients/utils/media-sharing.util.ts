import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  AssetScope,
  BRAND_SHARED_MEDIA_CATEGORIES,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';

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

/**
 * Leaves out the media a colleague kept to themselves: its preview is refused
 * to everyone else, so its tile would only ever show as broken. Media without a
 * recorded creator belongs to nobody and stays listed.
 */
export function buildVisibleMediaFilter(
  viewer: Pick<AuthenticatedUser, 'id' | 'userId'>,
): Prisma.IngredientWhereInput {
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
