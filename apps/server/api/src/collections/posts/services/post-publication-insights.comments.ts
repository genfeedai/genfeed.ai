import { escapeLikeWildcards } from '@api/helpers/utils/like-pattern/like-pattern.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { toPrismaCredentialPlatform } from '@genfeedai/contracts';
import type {
  PublicationInsightsQuery,
  PublicationInsightsScope,
} from '@genfeedai/contracts/interfaces/content/publication-insights.interface';
import type { Prisma, SocialMessageAnalytics } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';

/** What the insights show of a publication. */
export const PUBLICATION_SELECT = {
  analyticsCollectionState: true,
  createdAt: true,
  credentialId: true,
  description: true,
  externalId: true,
  id: true,
  platform: true,
  publicationDate: true,
  source: true,
  targetSettings: true,
  url: true,
  visibility: true,
} satisfies Prisma.PostSelect;

/**
 * A publication: a post, or a captured reply, which is stored as a comment with
 * the capture in `metadata.extensionCapture`.
 */
export type PublicationRecord = Prisma.PostGetPayload<{
  select: typeof PUBLICATION_SELECT;
}> & { isComment?: boolean };

export type PublicationSample = Pick<
  SocialMessageAnalytics,
  | 'date'
  | 'metricAvailability'
  | 'totalComments'
  | 'totalLikes'
  | 'totalSaves'
  | 'totalShares'
  | 'totalViews'
  | 'updatedAt'
> & { platform: string; publicationId: string };

/** What a publication URL names. */
export interface PublicationLookup {
  contextUrl: string;
  externalId: string | null;
  urls: string[];
}

const REPLY_SELECT = {
  body: true,
  createdAt: true,
  credentialId: true,
  externalMessageId: true,
  id: true,
  metadata: true,
  platform: true,
  publishedAt: true,
  sourceUrl: true,
} satisfies Prisma.SocialMessageSelect;

/**
 * The captured replies an insights query asks for; null when it asks for posts
 * of another origin. Only what the extension captured counts: a synced reply
 * never was a publication here.
 */
export function capturedCommentWhere(
  query: PublicationInsightsQuery,
  scope: PublicationInsightsScope,
  resolved: {
    lookup: PublicationLookup | null;
    platform: string | { in: string[] };
    publishedFrom?: Date;
    publishedTo?: Date;
  },
): Prisma.SocialMessageWhereInput | null {
  if (query.source && query.source !== 'extension') return null;
  const { lookup, platform, publishedFrom, publishedTo } = resolved;
  return scopedWhere(scope.organizationId, {
    AND: [
      { metadata: { equals: 1, path: ['extensionCapture', 'version'] } },
      ...(lookup
        ? [
            {
              OR: [
                { sourceUrl: { in: lookup.urls } },
                {
                  metadata: {
                    equals: lookup.contextUrl,
                    path: ['extensionCapture', 'contextUrl'],
                  },
                },
                ...(lookup.externalId
                  ? [{ externalMessageId: lookup.externalId }]
                  : []),
              ],
            },
          ]
        : []),
      ...(query.search
        ? [
            {
              body: {
                contains: escapeLikeWildcards(query.search),
                mode: 'insensitive' as const,
              },
            },
          ]
        : []),
      ...(query.externalId ? [{ externalMessageId: query.externalId }] : []),
    ],
    brandId: scope.brandId,
    platform,
    ...(query.credentialId ? { credentialId: { in: query.credentialId } } : {}),
    ...(publishedFrom || publishedTo
      ? { publishedAt: { gte: publishedFrom, lte: publishedTo } }
      : {}),
  } satisfies Prisma.SocialMessageWhereInput);
}

export const countCapturedReplies = traced(
  'countCapturedReplies',
  async (
    prisma: PrismaService,
    scope: PublicationInsightsScope,
    where: Prisma.SocialMessageWhereInput | null,
  ): Promise<number> => {
    if (!where) return 0;
    return prisma.socialMessage.count({
      where: scopedWhere(scope.organizationId, { ...where }),
    });
  },
);

export const findCapturedReplies = traced(
  'findCapturedReplies',
  async (
    prisma: PrismaService,
    scope: PublicationInsightsScope,
    where: Prisma.SocialMessageWhereInput | null,
    window: { skip?: number; take: number },
  ): Promise<PublicationRecord[]> => {
    if (!where) return [];
    const rows = await prisma.socialMessage.findMany({
      orderBy: [
        { publishedAt: { nulls: 'last', sort: 'desc' } },
        { createdAt: 'desc' },
        { id: 'asc' },
      ],
      select: REPLY_SELECT,
      skip: window.skip,
      take: window.take,
      where: scopedWhere(scope.organizationId, { ...where }),
    });
    return rows.map((row) => {
      const { extensionCapture } = readRecord(row.metadata);
      const capture = readRecord(extensionCapture);
      return {
        analyticsCollectionState:
          typeof capture.collectionState === 'string'
            ? capture.collectionState
            : 'unavailable',
        createdAt: row.createdAt,
        credentialId: row.credentialId,
        description: row.body,
        externalId: row.externalMessageId,
        id: row.id,
        isComment: true,
        platform: row.platform,
        publicationDate: row.publishedAt,
        source: 'extension',
        targetSettings: { extensionCapture: capture as Prisma.JsonObject },
        url: row.sourceUrl,
        visibility: visibilityOf(capture.observedVisibility),
      };
    });
  },
);

function visibilityOf(observed: unknown): string | null {
  return typeof observed === 'string' && observed !== 'unknown'
    ? observed
    : null;
}

export const latestCommentSamples = traced(
  'latestCommentSamples',
  async (
    prisma: PrismaService,
    messageIds: string[],
    scope: PublicationInsightsScope,
  ): Promise<PublicationSample[]> => {
    if (messageIds.length === 0) return [];
    const rows = await prisma.socialMessageAnalytics.findMany({
      distinct: ['socialMessageId'],
      orderBy: [
        { socialMessageId: 'asc' },
        { date: 'desc' },
        { updatedAt: 'desc' },
        { id: 'asc' },
      ],
      take: messageIds.length,
      where: scopedWhere(scope.organizationId, {
        brandId: scope.brandId,
        socialMessageId: { in: messageIds },
      }),
    });
    return rows.map((row) => ({
      ...row,
      platform: toPrismaCredentialPlatform(row.platform) ?? row.platform,
      publicationId: row.socialMessageId,
    }));
  },
);

/** The order of the insights list: newest first, undated last. */
export function newestFirst(records: PublicationRecord[]): PublicationRecord[] {
  const at = (date: Date | null) => date?.getTime() ?? Number.NEGATIVE_INFINITY;
  return records.sort((a, b) => {
    const byDate =
      at(a.publicationDate) === at(b.publicationDate)
        ? b.createdAt.getTime() - a.createdAt.getTime()
        : at(b.publicationDate) - at(a.publicationDate);
    if (byDate !== 0) return byDate;
    return a.id < b.id ? -1 : 1;
  });
}
