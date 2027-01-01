import {
  addDays,
  YOUTUBE_READ_DATA_DAYS,
} from '@api/collections/credentials/utils/youtube-data-deletion-schedule.util';
import { SocialSourcePlatform, SocialSourceType } from '@genfeedai/contracts';
import type { Prisma, PrismaClient } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const BATCH_SIZE = 500;
const BATCH_TIMEOUT_MS = 60_000;
const EMPTIED_ID_PREFIX = 'deleted:';

/** What is left of a collected post when other records need its row. */
export function emptySourcePostRow(id: string) {
  return {
    authorAvatarUrl: null,
    authorDisplayName: null,
    authorFollowersCount: null,
    authorHandle: null,
    authorId: null,
    externalId: `${EMPTIED_ID_PREFIX}${id}`,
    hashtags: [],
    inReplyToExternalId: null,
    isDeleted: true,
    mediaUrls: [],
    metrics: {},
    publishedAt: null,
    quotedExternalId: null,
    raw: {},
    sourceUrl: null,
    text: null,
    thumbnailUrl: null,
  } satisfies Prisma.SourcePostUncheckedUpdateManyInput;
}

/** What is left of listening evidence, which themes still point at. */
export function emptyListeningEvidenceRow(id: string) {
  return {
    authorExternalId: null,
    authorHandle: null,
    contentExcerpt: null,
    externalId: `${EMPTIED_ID_PREFIX}${id}`,
    isDeleted: true,
    metadata: {},
    metrics: {},
    sourceUrl: null,
  } satisfies Prisma.ListeningEvidenceUncheckedUpdateManyInput;
}

/**
 * Empties videos of followed channels and listening evidence last read from
 * YouTube 28 days ago. The rows stay for the likes, replies and themes that
 * point at them. A channel's own imported videos follow its connection instead.
 */
export const emptyOldYoutubeCollectedData = traced(
  'emptyOldYoutubeCollectedData',
  async (prisma: PrismaClient, now: Date): Promise<number> => {
    const readBefore = addDays(now, -YOUTUBE_READ_DATA_DAYS);
    return (
      (await emptyEvidence(prisma, readBefore)) +
      (await emptyPosts(prisma, readBefore))
    );
  },
);

async function emptyEvidence(
  prisma: PrismaClient,
  readBefore: Date,
): Promise<number> {
  const old = {
    collectedAt: { lt: readBefore },
    externalId: { not: { startsWith: EMPTIED_ID_PREFIX } },
    platform: SocialSourcePlatform.YOUTUBE,
  } satisfies Prisma.ListeningEvidenceWhereInput;
  let emptied = 0;
  for (;;) {
    // tenant-scope-ignore: YouTube's limit holds for every tenant, hidden rows included
    const rows = await prisma.listeningEvidence.findMany({
      select: { id: true, organizationId: true },
      take: BATCH_SIZE,
      where: old,
    });
    await prisma.$transaction(
      async (tx) => {
        for (const { id, organizationId } of rows) {
          // sql-risk-audit: ignore bulk-write-tenant-review -- One row by id and organizationId, only while it is still old; hidden ones included.
          // tenant-scope-ignore: one row by id and organizationId, hidden ones included
          await tx.listeningEvidence.updateMany({
            data: emptyListeningEvidenceRow(id),
            where: { ...old, id, organizationId },
          });
        }
      },
      { timeout: BATCH_TIMEOUT_MS },
    );
    emptied += rows.length;
    if (rows.length < BATCH_SIZE) return emptied;
  }
}

async function emptyPosts(
  prisma: PrismaClient,
  readBefore: Date,
): Promise<number> {
  // A new read of a followed channel renews `updatedAt` only. Hiding a row
  // renews it too without reading anything, so a hidden row has no later read.
  const old = {
    collectedAt: { lt: readBefore },
    externalId: { not: { startsWith: EMPTIED_ID_PREFIX } },
    OR: [{ updatedAt: { lt: readBefore } }, { isDeleted: true }],
    platform: SocialSourcePlatform.YOUTUBE,
    source: { sourceType: { not: SocialSourceType.OWN_ACCOUNT } },
  } satisfies Prisma.SourcePostWhereInput;
  let emptied = 0;
  for (;;) {
    // tenant-scope-ignore: YouTube's limit holds for every tenant, hidden rows included
    const rows = await prisma.sourcePost.findMany({
      select: { id: true, organizationId: true, sourceId: true },
      take: BATCH_SIZE,
      where: old,
    });
    await prisma.$transaction(
      async (tx) => {
        for (const { id, organizationId } of rows) {
          // sql-risk-audit: ignore bulk-write-tenant-review -- One row by id and organizationId, only while it is still old; hidden ones included.
          // tenant-scope-ignore: one row by id and organizationId, hidden ones included
          await tx.sourcePost.updateMany({
            data: emptySourcePostRow(id),
            where: { ...old, id, organizationId },
          });
        }
        // The next sync stops at this video, so it would not bring back the rest.
        // sql-risk-audit: ignore bulk-write-tenant-review -- Bound to the sources whose old videos were emptied just above.
        // tenant-scope-ignore: bound to the sources whose old videos were emptied just above
        await tx.socialSource.updateMany({
          data: { lastPostExternalId: null },
          where: { id: { in: rows.map(({ sourceId }) => sourceId) } },
        });
      },
      { timeout: BATCH_TIMEOUT_MS },
    );
    emptied += rows.length;
    if (rows.length < BATCH_SIZE) return emptied;
  }
}
