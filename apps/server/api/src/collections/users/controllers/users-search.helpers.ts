import type { UserStanding } from '@api/collections/users/dto/users-query.dto';
import { handleAllowedQuerySort } from '@api/helpers/utils/sort/sort.util';
import type { Prisma } from '@genfeedai/prisma';

/**
 * The `where` fragment for the superadmin user search: a case-insensitive
 * match on email, either name or the handle. An empty or blank term adds no
 * constraint.
 */
export function buildUserSearchWhere(
  search: string | undefined,
): Prisma.UserWhereInput {
  const term = search?.trim();
  if (!term) {
    return {};
  }

  const contains = { contains: term, mode: 'insensitive' } as const;
  return {
    OR: [
      { email: contains },
      { firstName: contains },
      { lastName: contains },
      { name: contains },
      { handle: contains },
    ],
  };
}

/**
 * The `where` fragment for the admin "Standing" filter. A ban holds until its
 * expiry (no expiry is permanent), so a user whose temporary ban has run out
 * is not banned, the same rule the identity resolver and the badge apply.
 * Banned wins over churned: a banned user who also unsubscribed shows as
 * banned. Churned is an unsubscribed user who is not banned; active is
 * everyone else. Deletion requested cuts across all three, so no request is
 * hidden by a ban. No standing adds no constraint.
 */
export function buildUserStandingWhere(
  standing: UserStanding | undefined,
  now: Date = new Date(),
): Prisma.UserWhereInput {
  const isBanned: Prisma.UserWhereInput = {
    banned: true,
    OR: [{ banExpires: null }, { banExpires: { gt: now } }],
  };
  const isNotBanned: Prisma.UserWhereInput = {
    OR: [{ banned: false }, { banExpires: { lte: now } }],
  };
  const isUnsubscribed: Prisma.UserWhereInput = {
    lifecycleEmailPreference: {
      is: { marketingUnsubscribedAt: { not: null } },
    },
  };
  switch (standing) {
    case 'banned':
      return isBanned;
    case 'churned':
      return { AND: [isNotBanned, isUnsubscribed] };
    case 'active':
      return { AND: [isNotBanned, { NOT: isUnsubscribed }] };
    case 'deletionRequested':
      return { deletionRequestedAt: { not: null } };
    default:
      return {};
  }
}

/** The relations the superadmin user detail loads. */
export const USER_DETAIL_POPULATE = [
  { path: 'settings' },
  { path: 'signupAttribution' },
  { path: 'lifecycleEmailPreference' },
];

/** Search and standing narrowed together, as one `AND` for the user list. */
export function buildUserListFilters(
  search: string | undefined,
  standing: UserStanding | undefined,
): Prisma.UserWhereInput[] {
  return [buildUserSearchWhere(search), buildUserStandingWhere(standing)];
}

/** Columns the superadmin user list can be ordered by. */
const USER_SORT_FIELDS: readonly string[] = [
  'createdAt',
  'email',
  'lastActiveAt',
  'name',
];

/** Nullable columns sort their empty values after the filled ones in both directions. */
const NULLABLE_USER_SORT_FIELDS: readonly string[] = [
  'email',
  'lastActiveAt',
  'name',
];

/** The columns a requested sort key orders by: the list shows a name built from `name` or the first and last name. */
const USER_SORT_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  name: ['name', 'firstName', 'lastName'],
};

/**
 * The `orderBy` for the superadmin user list: the requested column, then
 * newest first, then id, so rows with equal values keep a stable page order.
 * An unknown or missing sort falls back to newest first.
 */
export function buildUserOrderBy(
  sort: string | undefined,
): Prisma.UserOrderByWithRelationInput[] {
  const requested = handleAllowedQuerySort(sort, USER_SORT_FIELDS, {});

  const requestedOrder = Object.entries(requested).flatMap(
    ([field, direction]) =>
      (USER_SORT_COLUMNS[field] ?? [field]).map((column) => {
        const order = direction === 1 ? 'asc' : 'desc';
        return (
          NULLABLE_USER_SORT_FIELDS.includes(field)
            ? { [column]: { nulls: 'last', sort: order } }
            : { [column]: order }
        ) as Prisma.UserOrderByWithRelationInput;
      }),
  );

  return [
    ...requestedOrder,
    ...(requested.createdAt === undefined
      ? [{ createdAt: 'desc' } as const]
      : []),
    { id: 'desc' },
  ];
}
