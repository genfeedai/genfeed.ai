import {
  compareNewestFirst,
  POST_EVENT_KEYS,
} from '@api/collections/activities/utils/activity-post-groups.util';
import {
  CHARGE_MODEL,
  type GenerationFold,
  loadChargeFolds,
} from '@api/collections/activities/utils/generation-charge-groups.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/**
 * The activity list folds a generation's charges into the generation's row and
 * a post's events into the post's newest one. The functions here find the
 * folded rows of a whole list, not one page, so its totals and its unread count
 * match the rows it shows.
 *
 * `listWhere` is the list's own filter, already tenant scoped.
 */
type ListWhere = Record<string, unknown>;

const SCAN_BATCH = 1000;
const POST_BATCH = 5000;

const IS_READ = { equals: true, path: ['isRead'] };

/** Every way a row can be unread: marked so, or never opened. */
const UNREAD_WHERE: Prisma.ActivityWhereInput = {
  OR: [
    { data: { equals: false, path: ['isRead'] } },
    { data: { equals: Prisma.AnyNull, path: ['isRead'] } },
    { data: { equals: Prisma.AnyNull } },
  ],
};

const POST_EVENT_WHERE = {
  action: { in: [...POST_EVENT_KEYS] },
  entityId: { not: null },
  isDeleted: false,
  organizationId: { not: null },
} satisfies Prisma.ActivityWhereInput;

/** The listed rows that also match `filter`, a batch at a time, by id. */
async function* scanListed(
  prisma: PrismaService,
  listWhere: ListWhere,
  filter: Prisma.ActivityWhereInput,
) {
  let afterId: string | undefined;
  while (true) {
    // tenant-scope-ignore: `listWhere` is the list's scope, already run through the BaseService tenant and soft-delete filter
    const rows = await prisma.activity.findMany({
      orderBy: { id: 'asc' },
      select: {
        createdAt: true,
        entityId: true,
        id: true,
        organizationId: true,
      },
      take: SCAN_BATCH,
      where: {
        AND: [listWhere, filter, ...(afterId ? [{ id: { gt: afterId } }] : [])],
      },
    });
    if (rows.length) yield rows;
    if (rows.length < SCAN_BATCH) return;
    afterId = rows.at(-1)?.id;
  }
}

/** The folds of the listed charge rows that also match `filter`. */
async function loadListedChargeFolds(
  prisma: PrismaService,
  listWhere: ListWhere,
  filter: Prisma.ActivityWhereInput = {},
): Promise<GenerationFold[]> {
  const folds: GenerationFold[] = [];
  for await (const rows of scanListed(prisma, listWhere, {
    AND: [filter],
    entityModel: CHARGE_MODEL,
    isDeleted: false,
  })) {
    const chargeIds = new Map<string, string[]>();
    for (const { entityId, organizationId } of rows) {
      if (!entityId || !organizationId) continue;
      const ids = chargeIds.get(organizationId) ?? [];
      ids.push(entityId);
      chargeIds.set(organizationId, ids);
    }
    for (const [organizationId, ids] of chargeIds)
      folds.push(
        ...(await loadChargeFolds(prisma, organizationId, ids, listWhere)),
      );
  }
  return folds;
}

/** Every listed post event but the newest of each post. */
async function loadFoldedPostEventIds(
  prisma: PrismaService,
  listWhere: ListWhere,
): Promise<string[]> {
  const newestByPost = new Map<string, { createdAt: Date; id: string }>();
  const foldedIds: string[] = [];
  for await (const rows of scanListed(prisma, listWhere, POST_EVENT_WHERE)) {
    for (const { createdAt, entityId, id, organizationId } of rows) {
      const post = `${organizationId}:${entityId}`;
      const newest = newestByPost.get(post);
      if (newest && compareNewestFirst(newest, { createdAt, id }) < 0) {
        foldedIds.push(id);
        continue;
      }
      if (newest) foldedIds.push(newest.id);
      newestByPost.set(post, { createdAt, id });
    }
  }
  return foldedIds;
}

/**
 * The listed rows no page shows, because another row stands for them. Newest
 * first (ids sort by creation), so a caller that can't use all keeps the ones
 * on the first pages.
 */
export const loadHiddenActivityIds = traced(
  'loadHiddenActivityIds',
  async (prisma: PrismaService, listWhere: ListWhere): Promise<string[]> => {
    const [folds, postEventIds] = await Promise.all([
      loadListedChargeFolds(prisma, listWhere),
      loadFoldedPostEventIds(prisma, listWhere),
    ]);
    return [
      ...new Set([
        ...folds.flatMap(({ chargeActivityIds }) => chargeActivityIds),
        ...postEventIds,
      ]),
    ].sort((a, b) => (a < b ? 1 : -1));
  },
);

/** Unread charge rows, less the read generations they make unread. */
async function countHiddenUnreadCharges(
  prisma: PrismaService,
  listWhere: ListWhere,
): Promise<number> {
  const folds = await loadListedChargeFolds(prisma, listWhere, UNREAD_WHERE);
  const charges = new Set(
    folds.flatMap(({ unreadChargeActivityIds }) => unreadChargeActivityIds),
  );
  const generations = new Set(
    folds.flatMap(({ generationActivityId, isGenerationRead }) =>
      isGenerationRead ? [generationActivityId] : [],
    ),
  );
  return charges.size - generations.size;
}

/** Posts whose trail, listed or not, holds an unread event. */
async function countUnreadPosts(
  prisma: PrismaService,
  organizationId: string,
  postIds: string[],
): Promise<number> {
  const where = scopedWhere(organizationId, {
    action: { in: [...POST_EVENT_KEYS] },
    entityId: { in: postIds },
  });
  const [trails, readTrails] = await Promise.all([
    prisma.activity.groupBy({
      _count: { _all: true },
      by: ['entityId'],
      where,
    }),
    prisma.activity.groupBy({
      _count: { _all: true },
      by: ['entityId'],
      where: { ...where, data: IS_READ },
    }),
  ]);
  const readByPost = new Map(
    readTrails.map(({ _count, entityId }) => [entityId, _count._all]),
  );
  return trails.filter(
    ({ _count, entityId }) => (readByPost.get(entityId) ?? 0) < _count._all,
  ).length;
}

/** Unread post events, less the one row each unread post shows. */
async function countHiddenUnreadPostEvents(
  prisma: PrismaService,
  listWhere: ListWhere,
): Promise<number> {
  const where = { AND: [listWhere, POST_EVENT_WHERE] };
  const [posts, read] = await Promise.all([
    // tenant-scope-ignore: `listWhere` is the list's scope, already run through the BaseService tenant and soft-delete filter
    prisma.activity.groupBy({
      _count: { _all: true },
      by: ['organizationId', 'entityId'],
      where,
    }),
    // tenant-scope-ignore: same scope as the read above
    prisma.activity.count({ where: { AND: [where, { data: IS_READ }] } }),
  ]);
  const events = posts.reduce((total, { _count }) => total + _count._all, 0);

  const postIds = new Map<string, string[]>();
  for (const { entityId, organizationId } of posts) {
    if (!entityId || !organizationId) continue;
    const ids = postIds.get(organizationId) ?? [];
    ids.push(entityId);
    postIds.set(organizationId, ids);
  }
  let unreadPosts = 0;
  for (const [organizationId, ids] of postIds)
    for (let start = 0; start < ids.length; start += POST_BATCH)
      unreadPosts += await countUnreadPosts(
        prisma,
        organizationId,
        ids.slice(start, start + POST_BATCH),
      );
  return events - read - unreadPosts;
}

/**
 * How far counting stored unread rows overstates the unread rows of the list.
 * A folded row counts once, as unread while any row behind it is. Negative
 * when only events the filter leaves out are unread.
 */
export const countHiddenUnread = traced(
  'countHiddenUnread',
  async (prisma: PrismaService, listWhere: ListWhere): Promise<number> => {
    const [charges, postEvents] = await Promise.all([
      countHiddenUnreadCharges(prisma, listWhere),
      countHiddenUnreadPostEvents(prisma, listWhere),
    ]);
    return charges + postEvents;
  },
);
