import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type {
  BrandAccessActor,
  BrandAccessService,
} from '@api/authorization/brand-access/brand-access.service';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import type { Prisma } from '@genfeedai/prisma';
import type { RequestWithBody } from '@libs/interfaces/http.interface';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

type ListTenant = ReturnType<
  typeof CollectionFilterUtil.resolveListOrganizationId
>;

/** The caller as the brand access service knows them, API-key identity included. */
function libraryActor(user: User, organizationId: string): BrandAccessActor {
  return {
    apiKeyId: user.apiKeyId,
    isApiKey: user.isApiKey,
    organizationId,
    scopes: user.scopes,
    userId: user.userId || user.id,
  };
}

/**
 * Refuses a Library read of a brand the caller may not access. The saved brand
 * is not the limit: the app saves a brand switch in the background, and two
 * tabs can be open on different brands (#14626). An API key limited to some
 * brands has no switch, so it keeps to its own active brand.
 */
export const assertLibraryBrand = traced(
  'assertLibraryBrand',
  async (
    brandAccess: BrandAccessService | undefined,
    brandId: string | undefined,
    user: User,
    isSuperAdmin: boolean,
  ): Promise<void> => {
    if (!isEntityId(brandId) || isSuperAdmin || brandId === user.brandId) {
      return;
    }

    const isLimitedKey = user.isApiKey === true && user.allowedBrandIds;
    if (isLimitedKey || !brandAccess) {
      throw new ForbiddenException({
        detail: 'Access denied to this brand',
        title: 'Forbidden',
      });
    }

    await brandAccess.assert(libraryActor(user, user.organizationId), brandId);
  },
);

/**
 * `allBrands` widens a Library read only as far as the caller's brand access:
 * owners, admins, self-hosted installs and superadmins see every brand; a
 * member assigned to specific brands (or none) sees only those.
 */
export async function resolveAllBrandsFilter(
  brandAccess: BrandAccessService | undefined,
  tenant: Pick<ListTenant, 'organizationId'>,
  user: User,
  isSuperAdmin: boolean,
): Promise<Record<string, unknown> | undefined> {
  if (isSuperAdmin) {
    return undefined;
  }

  const userId = user.userId || user.id;
  if (!userId || !tenant.organizationId || !brandAccess) {
    throw new ForbiddenException({
      detail: 'Access denied to this organization',
      title: 'Forbidden',
    });
  }

  // API-key identity travels with the actor so a key's role cap applies.
  const { brandIds } = await brandAccess.resolve(
    libraryActor(user, tenant.organizationId),
  );

  // Unbranded assets are organization-shared, so a restricted member keeps
  // them alongside their assigned brands.
  return brandIds === undefined
    ? undefined
    : { OR: [{ brandId: { in: brandIds } }, { brandId: null }] };
}

/** The brand axis of a Library read, refused beyond the caller's access. */
export const resolveLibraryBrand = traced(
  'resolveLibraryBrand',
  async (
    brandAccess: BrandAccessService | undefined,
    query: { allBrands?: boolean; brandId?: string },
    tenant: ListTenant,
    user: User,
    isSuperAdmin: boolean,
  ): Promise<string | Record<string, unknown> | undefined> => {
    if (tenant.isOrganizationOverride) {
      return tenant.brandId;
    }
    if (query.allBrands && !query.brandId) {
      return await resolveAllBrandsFilter(
        brandAccess,
        tenant,
        user,
        isSuperAdmin,
      );
    }
    await assertLibraryBrand(brandAccess, query.brandId, user, isSuperAdmin);
    return CollectionFilterUtil.buildBrandFilter(query.brandId, user);
  },
);

/**
 * A resolved Library brand scope as a `where` clause: a brand id or `{ in }`
 * predicate narrows `brandId`; an `OR` branch (restricted all-brands) is
 * already a complete clause.
 */
export function libraryBrandWhere(
  scope: string | Record<string, unknown> | undefined,
): Prisma.IngredientWhereInput {
  if (!scope) {
    return {};
  }
  if (typeof scope === 'object' && 'OR' in scope) {
    return scope as Prisma.IngredientWhereInput;
  }
  return { brandId: scope } as Prisma.IngredientWhereInput;
}

/** Cache key of a Library read: tenant, session, access identity and query. */
export function libraryReadCacheKey(
  read: 'list' | 'summary',
  req: RequestWithBody,
): string {
  const tenant = CollectionFilterUtil.resolveListCacheScope(req);
  return `ingredients:${read}:org:${tenant.organizationId || 'global'}:sessionOrg:${req.user?.organizationId ?? 'global'}:brand:${req.user?.brandId ?? 'global'}:user:${req.user?.userId ?? req.user?.id ?? 'anonymous'}:access:${libraryCacheIdentity(req.user)}:query:${JSON.stringify(req.query)}`;
}

/**
 * Cache-key segment for the access identity behind a Library read. `allBrands`
 * results depend on the caller's API-key role cap, so a session and a scoped
 * key of the same user must never share a cached payload. A key's brand limit
 * is part of it too, so editing the limit takes effect on the next read.
 */
export function libraryCacheIdentity(requestUser: object | undefined): string {
  const user = requestUser as
    | Pick<User, 'allowedBrandIds' | 'apiKeyId' | 'isApiKey' | 'scopes'>
    | undefined;
  if (!user?.isApiKey) {
    return 'session';
  }
  const brands = user.allowedBrandIds
    ? [...user.allowedBrandIds].sort().join(',')
    : 'all';
  return `key:${user.apiKeyId ?? 'unknown'}:${[...(user.scopes ?? [])].sort().join(',')}:brands:${brands}`;
}
