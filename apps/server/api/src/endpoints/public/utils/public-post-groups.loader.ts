import { PUBLISHED_AND_LIVE_WHERE } from '@api/collections/posts/services/post-provider-draft.filter';
import {
  groupPublicPosts,
  type PostGroupCandidate,
  type PublicPostGroup,
} from '@api/endpoints/public/utils/public-cross-posts.util';
import { PUBLIC_BRAND_FILTER } from '@api/helpers/utils/public-brand/public-brand-filter.util';
import { PostVisibility } from '@genfeedai/contracts';
import { postVisibilityReadFilter } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { Prisma, type PrismaClient } from '@genfeedai/prisma';
import { PrismaWhereQuery } from '@libs/interfaces/query.interface';
import { traced } from '@libs/tracing/traced';

/** The newest public posts of a brand, or of every creator, that are set into groups. */
const PUBLIC_POST_GROUP_WINDOW = 1200;

/**
 * Characters of a caption the grouping reads. It keeps 80 characters of text
 * after stripping markup, so a cut this long gives the same key unless a
 * caption opens with more than ~900 characters of tags.
 */
const GROUP_DESCRIPTION_LENGTH = 1000;

interface GroupRow {
  brandId: string;
  createdAt: Date;
  description: string;
  groupId: string | null;
  id: string;
  platform: string | null;
  publishedAt: Date | null;
  url: string | null;
}

const PUBLIC_PUBLISHED_WHERE: PrismaWhereQuery = {
  AND: [
    PUBLISHED_AND_LIVE_WHERE,
    postVisibilityReadFilter(PostVisibility.PUBLIC),
  ],
  isDeleted: false,
  isHiddenFromProfile: false,
  removedFromPlatformAt: null,
  parentId: null,
};

type PostGroupReader = Pick<PrismaClient, '$queryRaw' | 'post'>;

/**
 * The newest posts `where` matches. The ids come from that filter; the second
 * read cuts each caption to the length the grouping needs in SQL, so full
 * captions never reach the request thread.
 */
async function readGroupRows(
  prisma: PostGroupReader,
  where: PrismaWhereQuery,
  brandClause: Prisma.Sql,
): Promise<GroupRow[]> {
  // sql-risk-audit: ignore unbounded-read -- `take` is PUBLIC_POST_GROUP_WINDOW (a thousand ids); the id-only select reads no captions.
  // tenant-scope-ignore: public read; every caller spreads PUBLIC_PUBLISHED_WHERE and pins one public brand or PUBLIC_BRAND_FILTER.
  const ordered = await prisma.post.findMany({
    orderBy: { createdAt: 'desc' },
    select: { id: true },
    take: PUBLIC_POST_GROUP_WINDOW,
    where,
  });
  if (ordered.length === 0) {
    return [];
  }
  // sql-risk-audit: ignore raw-sql-review -- Primary-key lookup of the public post ids selected above, with isDeleted = false; `left()` only trims the caption column.
  return await prisma.$queryRaw<GroupRow[]>(Prisma.sql`
      SELECT "id", "brandId", "platform", "url", "groupId", "createdAt",
             "publishedAt",
             left("description", ${GROUP_DESCRIPTION_LENGTH}) AS "description"
      FROM "posts"
      WHERE "id" IN (${Prisma.join(ordered.map((post) => post.id))})
        ${brandClause}
        AND "isDeleted" = false`);
}

/** The post groups of one brand's public profile, over its newest public posts. */
export const loadBrandPostGroups = traced(
  'loadBrandPostGroups',
  async (
    prisma: PostGroupReader,
    brandId: string,
  ): Promise<PublicPostGroup[]> => {
    const candidates: PostGroupCandidate[] = await readGroupRows(
      prisma,
      { ...PUBLIC_PUBLISHED_WHERE, brandId },
      Prisma.sql`AND "brandId" = ${brandId}`,
    );
    return groupPublicPosts(candidates);
  },
);

/**
 * The post groups across every public creator, over their newest posts.
 * `narrow` is the listing's own extra filter: a group leads with a copy the
 * listing shows, so a post whose first copy has no video is still listed among
 * videos through the copy that has one. Two creators who publish the same
 * words stay two groups.
 */
export const loadCommunityPostGroups = traced(
  'loadCommunityPostGroups',
  async (
    prisma: PostGroupReader,
    narrow: PrismaWhereQuery = {},
  ): Promise<PublicPostGroup[]> => {
    const rows = await readGroupRows(
      prisma,
      { ...PUBLIC_PUBLISHED_WHERE, ...PUBLIC_BRAND_FILTER, ...narrow },
      Prisma.empty,
    );
    const byBrand = new Map<string, GroupRow[]>();
    for (const row of rows) {
      const posts = byBrand.get(row.brandId);
      if (posts) posts.push(row);
      else byBrand.set(row.brandId, [row]);
    }
    return [...byBrand.values()].flatMap((posts) => groupPublicPosts(posts));
  },
);
