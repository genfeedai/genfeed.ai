import { normalizeExtensionPublication } from '@api/collections/posts/services/post-publication-capture.util';
import { storeCapturedReply } from '@api/collections/posts/services/post-publication-capture.write';
import { storeCollectedReply } from '@api/collections/source-posts/services/collected-comment.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { SocialSourceType, SourcePostKind } from '@genfeedai/contracts';
import type { SourcePostMetrics } from '@genfeedai/contracts/interfaces';
import type { ExtensionPublicationCaptureInput } from '@genfeedai/contracts/interfaces/content/extension-publication.interface';
import type { Prisma, PrismaClient } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import type { ReplyTable } from './legacy-replies.sql';
import type {
  CopyCounts,
  CopyOutcome,
  CopyReport,
} from './legacy-replies.types';

const BATCH_SIZE = 200;
const NO_COUNTS: CopyCounts = {
  commentDeleted: 0,
  copied: 0,
  failed: 0,
  originalDeleted: 0,
  threadDeleted: 0,
  threadSegment: 0,
  withoutPlatformId: 0,
};

/** Undoes one reply's transaction, and says what became of the reply. */
class RolledBack extends Error {
  constructor(readonly outcome: CopyOutcome) {
    super(outcome);
  }
}

type Reply = { id: string; organizationId: string };
type CollectedReply = Prisma.SourcePostGetPayload<{
  include: { source: { select: { credentialId: true; sourceType: true } } };
}>;
type CapturedReply = Prisma.PostGetPayload<{
  include: { postAnalytics: true };
}>;

/**
 * Copies every reply still stored as a post into a comment (#13112), through the
 * one comment writer. Each reply commits its comment and its pointer together, so
 * an interrupted run leaves whole replies behind and a rerun takes the rest.
 *
 * It hides nothing, and sets nothing off: the writer raises no unread count and
 * starts no workflow, and comments keep the time they were published.
 *
 * A dry run does the same work and rolls each reply back.
 */
export async function copyLegacyReplies(
  prisma: PrismaClient,
  isLive: boolean,
): Promise<CopyReport> {
  const tally = new Map<string, CopyReport['counts'][number]>();
  const failures: CopyReport['failures'] = [];
  const copyEach = async <Row extends Reply>(
    table: ReplyTable,
    load: (afterId: string) => Promise<Row[]>,
    copy: (tx: Prisma.TransactionClient, row: Row) => Promise<CopyOutcome>,
  ) => {
    for (let afterId = ''; ; ) {
      const rows = await load(afterId);
      for (const row of rows) {
        const outcome = await prisma
          .$transaction(async (tx) => {
            const result = await copy(tx, row);
            if (!isLive) throw new RolledBack(result);
            return result;
          })
          .catch((error: unknown): CopyOutcome => {
            if (error instanceof RolledBack) return error.outcome;
            const message =
              error instanceof Error ? error.message : String(error);
            failures.push({ id: row.id, message, table });
            return 'failed';
          });
        const { organizationId } = row;
        const key = `${organizationId}:${table}`;
        const entry = tally.get(key) ?? {
          counts: { ...NO_COUNTS },
          organizationId,
          table,
        };
        entry.counts[outcome] += 1;
        tally.set(key, entry);
      }
      const last = rows.at(-1);
      if (!last || rows.length < BATCH_SIZE) return;
      afterId = last.id;
    }
  };

  await copyEach<CollectedReply>(
    'source_posts',
    (afterId) =>
      // tenant-scope-ignore: maintenance over every organization; each reply is written inside its own.
      prisma.sourcePost.findMany({
        include: {
          source: { select: { credentialId: true, sourceType: true } },
        },
        orderBy: { id: 'asc' },
        take: BATCH_SIZE,
        where: {
          id: { gt: afterId },
          isDeleted: false,
          kind: SourcePostKind.REPLY,
          replacedByMessageId: null,
        },
      }),
    copyCollectedReply,
  );
  await copyEach<CapturedReply>(
    'posts',
    (afterId) =>
      // tenant-scope-ignore: maintenance over every organization; each reply is written inside its own.
      prisma.post.findMany({
        include: { postAnalytics: { where: { isDeleted: false } } },
        orderBy: { id: 'asc' },
        take: BATCH_SIZE,
        where: {
          id: { gt: afterId },
          isDeleted: false,
          replacedByMessageId: null,
          source: 'extension',
          targetSettings: {
            equals: 'reply',
            path: ['extensionCapture', 'publicationKind'],
          },
        },
      }),
    copyCapturedReply,
  );
  return { counts: [...tally.values()], failures };
}

/** What still has to be copied before the originals may be hidden. */
export function countUncopied(report: CopyReport): number {
  return report.counts.reduce(
    (sum, { counts }) =>
      sum + counts.copied + counts.commentDeleted + counts.failed,
    0,
  );
}

async function copyCollectedReply(
  tx: Prisma.TransactionClient,
  row: CollectedReply,
): Promise<CopyOutcome> {
  const comment = await storeCollectedReply(tx, {
    brandId: row.brandId,
    credentialId: row.source.credentialId,
    isOwnAccount: row.source.sourceType === SocialSourceType.OWN_ACCOUNT,
    organizationId: row.organizationId,
    post: {
      ...row,
      metrics: readRecord(row.metrics) as SourcePostMetrics,
      raw: readRecord(row.raw),
    },
    sourceId: row.sourceId,
  });
  const target = comment?.id ?? (await findDeletedComment(tx, row));
  if (!target) return 'threadDeleted';
  const pointed = await tx.sourcePost.updateMany({
    data: { replacedByMessageId: target },
    where: scopedWhere(row.organizationId, { id: row.id }),
  });
  if (pointed.count === 0) throw new RolledBack('originalDeleted');
  return comment ? 'copied' : 'commentDeleted';
}

async function copyCapturedReply(
  tx: Prisma.TransactionClient,
  row: CapturedReply,
): Promise<CopyOutcome> {
  const { brandId, externalId, platform, publicationDate } = row;
  if (!externalId || !brandId || !platform || !publicationDate)
    return 'withoutPlatformId';
  const extensionCapture = readRecord(
    readRecord(row.targetSettings).extensionCapture,
  );
  const author = readRecord(extensionCapture.author);
  const text = (value: unknown) =>
    typeof value === 'string' && value ? value : undefined;
  const capture: ExtensionPublicationCaptureInput = {
    author: {
      externalId: text(author.externalId),
      handle: text(author.handle),
    },
    brandId,
    contextUrl: text(extensionCapture.contextUrl),
    description: row.description ?? '',
    externalId,
    platform: platform as ExtensionPublicationCaptureInput['platform'],
    publicationDate: publicationDate.toISOString(),
    publicationKind: 'reply',
    url: row.url ?? undefined,
  };
  const { comment, isThreadSegment } = await storeCapturedReply(
    tx,
    capture,
    { brandId, organizationId: row.organizationId, userId: row.userId },
    {
      // Its own link names it; the parent's only does where there is none.
      ...normalizeExtensionPublication(
        capture.url ? { ...capture, contextUrl: undefined } : capture,
      ),
      url: row.url,
    },
    {
      // The account it was recorded under, also when that one is gone since.
      credentialId: row.credentialId,
      extensionCapture: {
        ...(extensionCapture as Prisma.JsonObject),
        collectionState: row.analyticsCollectionState,
        // The insights read the column, which can differ from the capture.
        observedVisibility: row.visibility ?? 'unknown',
      },
    },
  );
  if (isThreadSegment) return 'threadSegment';
  const target =
    comment?.id ??
    (await findDeletedComment(tx, { ...row, brandId, externalId, platform }));
  if (!target) return 'threadDeleted';
  if (comment)
    await tx.socialMessageAnalytics.createMany({
      data: row.postAnalytics.map((sample) => ({
        brandId,
        clicks: sample.clicks,
        createdAt: sample.createdAt,
        credentialId: sample.credentialId,
        date: sample.date,
        engagementRate: sample.engagementRate,
        impressions: sample.impressions,
        metricAvailability: sample.metricAvailability ?? {},
        organizationId: row.organizationId,
        platform,
        reach: sample.reach,
        socialMessageId: comment.id,
        totalComments: sample.totalComments,
        totalCommentsIncrement: sample.totalCommentsIncrement,
        totalLikes: sample.totalLikes,
        totalLikesIncrement: sample.totalLikesIncrement,
        totalSaves: sample.totalSaves,
        totalSavesIncrement: sample.totalSavesIncrement,
        totalShares: sample.totalShares,
        totalSharesIncrement: sample.totalSharesIncrement,
        totalViews: sample.totalViews,
        totalViewsIncrement: sample.totalViewsIncrement,
        updatedAt: sample.updatedAt,
        videoViews: sample.videoViews,
      })),
      skipDuplicates: true,
    });
  const pointed = await tx.post.updateMany({
    data: { replacedByMessageId: target },
    where: scopedWhere(row.organizationId, { id: row.id }),
  });
  if (pointed.count === 0) throw new RolledBack('originalDeleted');
  return comment ? 'copied' : 'commentDeleted';
}

/** The comment a person deleted: the reply points at it, and it stays deleted. */
async function findDeletedComment(
  tx: Prisma.TransactionClient,
  reply: {
    brandId: string;
    externalId: string;
    organizationId: string;
    platform: string;
  },
): Promise<string | null> {
  const comment = await tx.socialMessage.findFirst({
    select: { id: true },
    where: scopedWhere(reply.organizationId, {
      brandId: reply.brandId,
      externalMessageId: reply.externalId,
      isDeleted: true,
      platform: reply.platform,
    }),
  });
  return comment?.id ?? null;
}
