import { PUBLISHED_AND_LIVE_WHERE } from '@api/collections/posts/services/post-provider-draft.filter';
import {
  groupPublicPosts,
  type PostGroupCandidate,
  type PublicPostGroup,
} from '@api/endpoints/public/utils/public-cross-posts.util';
import { PostVisibility } from '@genfeedai/contracts';
import { postVisibilityReadFilter } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { Prisma, type PrismaClient } from '@genfeedai/prisma';
import { PrismaWhereQuery } from '@libs/interfaces/query.interface';
import { traced } from '@libs/tracing/traced';

/** The newest public posts of a brand that are set into groups. */
const PUBLIC_POST_GROUP_WINDOW = 1200;

/**
 * Characters of a caption the grouping reads. It keeps 80 characters of text
 * after stripping markup, so a cut this long gives the same key unless a
 * caption opens with more than ~900 characters of tags.
 */
const GROUP_DESCRIPTION_LENGTH = 1000;

interface GroupRow {
  createdAt: Date;
  description: string;
  groupId: string | null;
  id: string;
  platform: string | null;
  publishedAt: Date | null;
  url: string | null;
}

function publicPublishedWhere(brandId: string): PrismaWhereQuery {
  return {
    AND: [
      PUBLISHED_AND_LIVE_WHERE,
      postVisibilityReadFilter(PostVisibility.PUBLIC),
    ],
    brandId,
    isDeleted: false,
    isHiddenFromProfile: false,
    removedFromPlatformAt: null,
    parentId: null,
  };
}

/**
 * The post groups of one brand's public profile, over its newest public
 * posts. The ids come from the public, undeleted brand filter; the second read
 * cuts each caption to the length the grouping needs in SQL, so full captions
 * never reach the request thread.
 */
export const loadBrandPostGroups = traced(
  'loadBrandPostGroups',
  async (
    prisma: Pick<PrismaClient, '$queryRaw' | 'post'>,
    brandId: string,
  ): Promise<PublicPostGroup[]> => {
    // sql-risk-audit: ignore unbounded-read -- `take` is PUBLIC_POST_GROUP_WINDOW (a thousand ids); the id-only select reads no captions.
    // tenant-scope-ignore: public profile read; publicPublishedWhere pins one public brand and isDeleted: false.
    const ordered = await prisma.post.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true },
      take: PUBLIC_POST_GROUP_WINDOW,
      where: publicPublishedWhere(brandId),
    });
    if (ordered.length === 0) {
      return [];
    }
    // sql-risk-audit: ignore raw-sql-review -- Primary-key lookup of the ids selected above, pinned to one brand and isDeleted = false; `left()` only trims the caption column.
    const rows = await prisma.$queryRaw<GroupRow[]>(Prisma.sql`
      SELECT "id", "platform", "url", "groupId", "createdAt", "publishedAt",
             left("description", ${GROUP_DESCRIPTION_LENGTH}) AS "description"
      FROM "posts"
      WHERE "id" IN (${Prisma.join(ordered.map((post) => post.id))})
        AND "brandId" = ${brandId}
        AND "isDeleted" = false`);
    const candidates: PostGroupCandidate[] = rows;
    return groupPublicPosts(candidates);
  },
);
