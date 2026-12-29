import { medianMultiple } from '@api/collections/outlier-library/services/outlier-caption-openings';
import {
  listedQueryWhere,
  OUTLIER_ANALYSES_LISTED_MAX,
  oldestListedPublish,
} from '@api/collections/outlier-library/services/outlier-ranked-read';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  OUTLIER_FORMAT_MIN_CREATORS,
  OUTLIER_VIDEO_FORMATS,
  type OutlierFormatGroup,
  type OutlierFormats,
  type OutlierLibraryListQuery,
} from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

const MAX_EXAMPLES = 3;

/**
 * The formats of the watched videos the same filters list. A format shows once
 * enough different creators used it; a creator counts once and gives at most
 * one example, however many of their videos were watched.
 */
export const readOutlierFormats = traced(
  'readOutlierFormats',
  async (
    prisma: PrismaService,
    query: OutlierLibraryListQuery,
    now: Date,
  ): Promise<OutlierFormats> => {
    const analyses = await prisma.outlierVideoAnalysis.findMany({
      select: { externalId: true, platform: true, videoFormat: true },
      take: OUTLIER_ANALYSES_LISTED_MAX,
      where: {
        analysedAt: { gte: oldestListedPublish(now) },
        status: 'analysed',
      },
    });
    if (analyses.length === 0) {
      return { analysedCount: 0, groups: [] };
    }
    const where = await listedQueryWhere(prisma, query, now);
    const posts = await prisma.outlierPost.findMany({
      orderBy: [{ rankRatio: 'desc' }, { views: 'desc' }, { id: 'asc' }],
      select: {
        captionExcerpt: true,
        countsReadAt: true,
        creator: { select: { handle: true, id: true } },
        externalId: true,
        id: true,
        outlierRatio: true,
        platform: true,
        url: true,
      },
      take: analyses.length,
      where: {
        AND: [
          where,
          {
            OR: analyses.map(({ externalId, platform }) => ({
              externalId,
              platform,
            })),
          },
        ],
      },
    });
    const formatOf = new Map(
      analyses.map(({ externalId, platform, videoFormat }) => [
        `${platform}:${externalId}`,
        videoFormat,
      ]),
    );
    const groups: OutlierFormatGroup[] = [];
    for (const format of OUTLIER_VIDEO_FORMATS) {
      if (format === 'other') continue;
      const matching = posts.filter(
        (post) =>
          formatOf.get(`${post.platform}:${post.externalId}`) === format,
      );
      const firstByCreator = new Map<string, (typeof matching)[number]>();
      for (const post of matching) {
        if (!firstByCreator.has(post.creator.id)) {
          firstByCreator.set(post.creator.id, post);
        }
      }
      if (firstByCreator.size < OUTLIER_FORMAT_MIN_CREATORS) continue;
      groups.push({
        creatorCount: firstByCreator.size,
        examples: [...firstByCreator.values()]
          .slice(0, MAX_EXAMPLES)
          .map((post) => ({
            caption: post.captionExcerpt ?? '',
            countsReadAt: post.countsReadAt.toISOString(),
            creator: post.creator.handle,
            id: post.id,
            multiple: post.outlierRatio,
            url: post.url,
          })),
        format,
        medianMultiple: medianMultiple(
          matching.map(({ outlierRatio }) => outlierRatio),
        ),
      });
    }
    return {
      analysedCount: posts.length,
      groups: groups.sort(
        (a, b) =>
          b.creatorCount - a.creatorCount ||
          b.medianMultiple - a.medianMultiple,
      ),
    };
  },
);
