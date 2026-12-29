import { hiddenYoutubeSql } from '@api/action-origin/youtube-app-only.policy';
import { readCollectedDetails } from '@api/collections/social-inbox/services/comments/comment-metadata.util';
import type {
  CollectedReplyFilter,
  CollectedReplyReader,
  FeedWindow,
} from '@api/collections/source-posts/services/collected-replies/collected-reply.types';
import { toContainsPattern } from '@api/helpers/utils/like-pattern/like-pattern.util';
import { scopedWhere } from '@api/index';
import { Prisma, type SourcePost } from '@genfeedai/prisma';
import { readSourcePostReferences } from '@helpers/content/source-post-publication.helper';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { brandLimitSql } from '@libs/prisma/brand-limit.sql';
import { traced } from '@libs/tracing/traced';

/**
 * A collected reply is a comment, and the feeds show it next to the posts of the
 * same source. These reads give it the shape of a collected post.
 *
 * A reply row a comment has replaced is not read from `source_posts` any more,
 * hidden or not, so each reply is counted once before, during and after the copy.
 * Two reads of one request can stand on either side of a commit; the next is right.
 */
export const NOT_REPLACED = {
  replacedByMessageId: null,
} satisfies Prisma.SourcePostWhereInput;

const REPLY_SELECT = {
  body: true,
  brandId: true,
  createdAt: true,
  externalMessageId: true,
  externalParentMessageId: true,
  id: true,
  isDeleted: true,
  metadata: true,
  organizationId: true,
  platform: true,
  publishedAt: true,
  senderAvatarUrl: true,
  senderExternalId: true,
  senderHandle: true,
  senderName: true,
  sourceUrl: true,
  updatedAt: true,
  userId: true,
} satisfies Prisma.SocialMessageSelect;

type CollectedReplyRow = Prisma.SocialMessageGetPayload<{
  select: typeof REPLY_SELECT;
}>;

/** The two dates a collected post is ordered and filtered by. */
const COLLECTED_AT = Prisma.sql`coalesce((m."metadata"->'collected'->>'collectedAt')::timestamptz AT TIME ZONE 'UTC', m."createdAt")`;
const FEED_DATE = Prisma.sql`coalesce(m."publishedAt", ${COLLECTED_AT})`;

/** The comments in a feed: a collected reply of one of the sources asked for. */
function inFeed(organizationId: string, filter: CollectedReplyFilter) {
  const search = filter.search?.trim();
  const pattern = search ? toContainsPattern(search) : null;
  return Prisma.sql`FROM "social_messages" m
    CROSS JOIN LATERAL jsonb_array_elements_text(m."metadata"->'collected'->'sourceIds') AS feed("sourceId")
    JOIN "social_sources" s
      ON s."id" = feed."sourceId" AND s."organizationId" = m."organizationId" AND s."brandId" = m."brandId"
    WHERE m."organizationId" = ${organizationId} AND m."brandId" = ${filter.brandId}
      AND NOT m."isDeleted" ${brandLimitSql('m."brandId"')} ${hiddenYoutubeSql('m."platform"')}
      ${filter.sourceIds ? Prisma.sql`AND s."id" = ANY(${filter.sourceIds}::text[])` : Prisma.empty}
      ${filter.sourceTypes ? Prisma.sql`AND s."sourceType" = ANY(${filter.sourceTypes}::text[])` : Prisma.empty}
      ${filter.excludeSourceTypes?.length ? Prisma.sql`AND s."sourceType" <> ALL(${filter.excludeSourceTypes}::text[])` : Prisma.empty}
      ${filter.isLiveSourceOnly ? Prisma.sql`AND NOT s."isDeleted"` : Prisma.empty}
      ${filter.externalId ? Prisma.sql`AND m."externalMessageId" = ${filter.externalId}` : Prisma.empty}
      ${filter.platform ? Prisma.sql`AND m."platform" = ${filter.platform}` : Prisma.empty}
      ${filter.since ? Prisma.sql`AND ${FEED_DATE} >= ${filter.since}` : Prisma.empty}
      ${filter.until ? Prisma.sql`AND ${FEED_DATE} <= ${filter.until}` : Prisma.empty}
      ${pattern ? Prisma.sql`AND (m."body" ILIKE ${pattern} OR m."senderHandle" ILIKE ${pattern} OR m."senderName" ILIKE ${pattern})` : Prisma.empty}`;
}

function toSourcePost(row: CollectedReplyRow, sourceId?: string): SourcePost {
  const collected = readCollectedDetails(row.metadata);
  const references = readSourcePostReferences(collected?.raw);
  return {
    authorAvatarUrl: row.senderAvatarUrl,
    authorDisplayName: row.senderName,
    authorFollowersCount: collected?.authorFollowersCount ?? null,
    authorHandle: row.senderHandle,
    authorId: row.senderExternalId,
    brandId: row.brandId ?? '',
    collectedAt: collected ? new Date(collected.collectedAt) : row.createdAt,
    contentType: collected?.contentType ?? 'text',
    createdAt: row.createdAt,
    externalId: row.externalMessageId ?? '',
    hashtags: collected?.hashtags ?? [],
    id: row.id,
    inReplyToExternalId: row.externalParentMessageId,
    isDeleted: row.isDeleted,
    kind: 'REPLY',
    mediaUrls: collected?.mediaUrls ?? [],
    metrics: (collected?.metrics ?? {}) as Prisma.JsonObject,
    organizationId: row.organizationId,
    platform: row.platform,
    publishedAt: row.publishedAt,
    quotedExternalId: references.quotedExternalId,
    raw: (collected?.raw ?? {}) as Prisma.JsonObject,
    replacedAt: null,
    replacedByMessageId: null,
    sourceId: sourceId ?? collected?.sourceIds[0] ?? '',
    sourceUrl: row.sourceUrl,
    text: row.body,
    thumbnailUrl: collected?.thumbnailUrl ?? null,
    updatedAt: row.updatedAt,
    userId: row.userId,
  };
}

/** Collected replies in the shape of a collected post, in the order of `mergeNewest`. */
export const findCollectedReplies = traced(
  'findCollectedReplies',
  async (
    db: CollectedReplyReader,
    organizationId: string,
    filter: CollectedReplyFilter,
    window: FeedWindow,
  ): Promise<SourcePost[]> => {
    const found = await runHandledRawSql('brand-filtered', () =>
      db.$queryRaw<Array<{ id: string; sourceId: string }>>(Prisma.sql`
      SELECT m."id", min(s."id") AS "sourceId" ${inFeed(organizationId, filter)}
      GROUP BY m."id"
      ORDER BY m."publishedAt" DESC ${window.isUndatedLast ? Prisma.sql`NULLS LAST` : Prisma.sql`NULLS FIRST`},
        ${COLLECTED_AT} DESC, m."id"
      LIMIT ${window.take} OFFSET ${window.skip ?? 0}`),
    );
    if (found.length === 0) return [];
    const rows = await db.socialMessage.findMany({
      select: REPLY_SELECT,
      take: found.length,
      where: scopedWhere(organizationId, {
        brandId: filter.brandId,
        id: { in: found.map((reply) => reply.id) },
      }),
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return found.flatMap(({ id, sourceId }) => {
      const row = byId.get(id);
      return row ? [toSourcePost(row, sourceId)] : [];
    });
  },
);

/** How many collected replies the feed of each source shows. */
export const countCollectedRepliesBySource = traced(
  'countCollectedRepliesBySource',
  async (
    db: CollectedReplyReader,
    organizationId: string,
    filter: CollectedReplyFilter,
  ): Promise<Record<string, number>> => {
    const rows = await runHandledRawSql('brand-filtered', () =>
      db.$queryRaw<Array<{ replies: number; sourceId: string }>>(Prisma.sql`
      SELECT s."id" AS "sourceId", count(*)::int AS replies
      ${inFeed(organizationId, filter)} GROUP BY s."id"`),
    );
    return Object.fromEntries(rows.map((row) => [row.sourceId, row.replies]));
  },
);

export const countCollectedReplies = traced(
  'countCollectedReplies',
  async (
    db: CollectedReplyReader,
    organizationId: string,
    filter: CollectedReplyFilter,
  ): Promise<number> => {
    const [row] = await runHandledRawSql('brand-filtered', () =>
      db.$queryRaw<Array<{ replies: number }>>(Prisma.sql`
      SELECT count(DISTINCT m."id")::int AS replies
      ${inFeed(organizationId, filter)}`),
    );
    return row?.replies ?? 0;
  },
);

/** One page of posts and replies together, in the order of the feeds. */
export function mergeNewest<
  Item extends {
    collectedAt?: Date | string | null;
    id: string;
    publishedAt?: Date | string | null;
  },
>(posts: Item[], replies: Item[], window: FeedWindow): Item[] {
  const at = (item: Item) =>
    item.publishedAt
      ? new Date(item.publishedAt).getTime()
      : window.isUndatedLast
        ? Number.NEGATIVE_INFINITY
        : Number.POSITIVE_INFINITY;
  return [...posts, ...replies]
    .sort((a, b) =>
      at(a) === at(b)
        ? new Date(b.collectedAt ?? 0).getTime() -
            new Date(a.collectedAt ?? 0).getTime() || (a.id < b.id ? -1 : 1)
        : at(b) - at(a),
    )
    .slice(window.skip ?? 0, (window.skip ?? 0) + window.take);
}

/**
 * What a feed item's id names: a collected post, or a reply by its comment's id.
 * Saved links can still name the reply row a comment replaced.
 */
export const findFeedItem = traced(
  'findFeedItem',
  async (
    db: CollectedReplyReader,
    organizationId: string,
    id: string,
    brandId?: string,
  ): Promise<{ isComment: boolean; item: SourcePost } | null> => {
    const brand = brandId ? { brandId } : {};
    const post = await db.sourcePost.findFirst({
      where: scopedWhere(organizationId, {
        ...brand,
        id,
        // A replaced row is hidden, and still leads to its comment.
        OR: [{ isDeleted: false }, { replacedByMessageId: { not: null } }],
        isDeleted: undefined,
      }),
    });
    if (post && !post.replacedByMessageId)
      return { isComment: false, item: post };
    const row = await db.socialMessage.findFirst({
      select: REPLY_SELECT,
      where: scopedWhere(organizationId, {
        ...brand,
        id: post?.replacedByMessageId ?? id,
      }),
    });
    // Any other comment is not a feed item; its id must not open one here.
    return row && (post || readCollectedDetails(row.metadata))
      ? { isComment: true, item: toSourcePost(row, post?.sourceId) }
      : null;
  },
);
