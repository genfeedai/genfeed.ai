import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { resolveAllBrandsFilter } from '@api/collections/ingredients/utils/library-brand-scope.util';
import type { PersonasQueryDto } from '@api/collections/personas/dto/personas-query.dto';
import { brandAvailabilityWhere } from '@api/collections/personas/utils/persona-availability.util';
import { personaSearchWhere } from '@api/collections/personas/utils/persona-search.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import type { PrismaFindAllInput } from '@api/shared/services/base/base.service';
import { PersonaAvailabilityMode, PersonaStatus } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';
import type { Request } from 'express';

const LEADING_AT = /^@/;

/**
 * Brands an `allBrands` read is limited to: every brand of the organization
 * for owners, admins and superadmins, otherwise the caller's assigned brands.
 * `undefined` means no restriction.
 */
export const resolveAllowedPersonaBrandIds = traced(
  'resolveAllowedPersonaBrandIds',
  async (
    brandAccess: BrandAccessService | undefined,
    query: PersonasQueryDto,
    user: User,
    request: Request,
  ): Promise<string[] | undefined> => {
    const tenant = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      request,
    );
    const scope = await resolveAllBrandsFilter(
      brandAccess,
      tenant,
      user,
      getIsSuperAdmin(user, request),
    );
    const clauses = scope?.OR as
      | Array<{ brandId: { in: string[] } | null }>
      | undefined;
    return clauses?.find((clause) => clause.brandId !== null)?.brandId?.in;
  },
);

/**
 * What a restricted member's organization-wide read keeps: characters owned
 * by an assigned brand, characters shared to at least one assigned brand, and
 * unbranded ones, which are organization-shared like unbranded assets.
 * Organization scope itself is applied by the caller's tenant match.
 */
function restrictedAllBrandsWhere(allowedBrandIds: string[]) {
  return {
    OR: [
      { brandId: { in: allowedBrandIds } },
      { brandId: null },
      ...(allowedBrandIds.length > 0
        ? [
            { availabilityMode: PersonaAvailabilityMode.ALL_BRANDS },
            {
              availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
              availableBrandIds: { hasSome: allowedBrandIds },
            },
          ]
        : []),
    ],
  };
}

export function buildPersonasFindAllQuery(
  user: User,
  query: PersonasQueryDto,
  allowedBrandIds?: string[],
): PrismaFindAllInput {
  const match: Record<string, unknown> = {
    isDeleted: query.isDeleted ?? false,
  };
  CollectionFilterUtil.applyAuthorizedTenantMatch(match, query, user);

  // Characters owned by the brand plus those shared to it, in one query.
  const isAllBrands = Boolean(query.allBrands) && !query.brandId;
  const brandId = isAllBrands ? undefined : match.brandId;
  delete match.brandId;
  if (typeof brandId === 'string') {
    match.AND = [brandAvailabilityWhere(brandId)];
  }
  if (isAllBrands && allowedBrandIds !== undefined) {
    match.AND = [restrictedAllBrandsWhere(allowedBrandIds)];
  }

  if (query.status) {
    match.status = query.status;
  }
  if (query.avatarProvider) {
    match.avatarProvider = query.avatarProvider;
  }
  if (query.assignedMember) {
    match.assignedMembers = { some: { id: query.assignedMember } };
  }

  if (query.isMentionable) {
    match.handle = { not: null };
    match.status =
      query.status && query.status !== PersonaStatus.ARCHIVED
        ? query.status
        : PersonaStatus.ACTIVE;
  }

  const prefix = query.q?.trim();
  if (prefix) {
    match.OR = [
      { handle: { startsWith: prefix.toLowerCase(), mode: 'insensitive' } },
      { label: { startsWith: prefix, mode: 'insensitive' } },
    ];
  }

  const search = query.search?.trim().replace(LEADING_AT, '');
  if (search) {
    match.AND = [
      ...((match.AND as unknown[] | undefined) ?? []),
      personaSearchWhere(search),
    ];
  }

  const input: PrismaFindAllInput & {
    grantedSearch?: string;
    grantedToBrandId?: string;
  } = {
    orderBy: handleQuerySort(query.sort),
    where: match,
  };
  // Characters granted to the organization join the brand list, narrowed by
  // the same search, but not the filtered views below.
  const hasFilters = Boolean(
    query.status ||
      query.avatarProvider ||
      query.assignedMember ||
      query.isMentionable ||
      query.q?.trim(),
  );
  if (typeof brandId === 'string' && !hasFilters) {
    input.grantedToBrandId = brandId;
    if (search) {
      input.grantedSearch = search;
    }
  }
  return input;
}
