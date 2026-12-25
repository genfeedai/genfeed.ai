import { fetchProfileClaimable } from '@data/profile-claim';
import { toPlainMedia } from '@data/public-media-transport';
import { AssetScope } from '@genfeedai/contracts';
import {
  CREATOR_PROFILE_TABS,
  type CreatorProfileTab,
} from '@genfeedai/contracts/constants';
import type {
  IImage,
  IPaginatedResponse,
  IPublicBrandAnalytics,
  IPublicBrandReach,
  IVideo,
} from '@genfeedai/contracts/interfaces';
import type { Article } from '@models/content/article.model';
import type { Post } from '@models/content/post.model';
import type { Brand } from '@models/organization/brand.model';
import type { CreatorTabCounts } from '@props/content/creator.props';
import { PublicService } from '@services/external/public.service';
import { cache } from 'react';

/** Tiles per page of the images and videos views. */
export const CREATOR_PAGE_SIZE = 20;

/** Tiles of each media kind on the profile itself; the rest is behind "View more". */
export const CREATOR_SECTION_SIZE = 6;

/** Posts the profile leads with, by engagement, then the newest others. */
export const CREATOR_TOP_POSTS = 3;
export const CREATOR_LATEST_POSTS = 3;

/** Articles on the profile: one row of the blog's card grid. */
export const CREATOR_LATEST_ARTICLES = 3;

/** The most the API returns in one page; the posts and articles galleries read whole lists in pages of it. */
export const CREATOR_GALLERY_PAGE_SIZE = 100;

/** A gallery stops here, so one runaway profile cannot make an unbounded render. */
const CREATOR_GALLERY_MAX_PAGES = 5;

export interface CreatorProfileData {
  brand: Brand;
  counts: CreatorTabCounts;
  /** True when the creator's public Analytics page can be shown. */
  hasAnalytics: boolean;
  /** True while the profile was prepared for someone and waits to be claimed. */
  isClaimable: boolean;
  /** Lifetime totals; null when the API has none or could not answer. */
  reach: IPublicBrandReach | null;
}

/** One page of the images or videos view. */
export type CreatorWallPage =
  | {
      items: IImage[];
      kind: 'images';
      page: number;
      total: number;
      totalPages: number;
    }
  | {
      items: IVideo[];
      kind: 'videos';
      page: number;
      total: number;
      totalPages: number;
    };

function emptyPage<T>(pageSize: number): IPaginatedResponse<T> {
  return {
    hasNext: false,
    hasPrevious: false,
    items: [],
    page: 1,
    pageSize,
    total: 0,
    totalPages: 1,
  };
}

// Null means the API answered that no public brand has this handle, and the
// page turns it into a 404. A failed request throws instead, so an outage is a
// server error and never a cached 404 for a profile that exists.
export const getPublicBrandBySlug = cache(
  (slug: string): Promise<Brand | null> =>
    PublicService.getInstance().findPublicProfileBySlug(slug),
);

/** The creator's referral code for sign-up links, or null when there is none. */
export const getPublicReferralCode = cache(
  async (brandId: string): Promise<string | null> => {
    try {
      return await PublicService.getInstance().findPublicReferralCode(brandId);
    } catch {
      return null;
    }
  },
);

const readPublicAnalytics = cache(
  (brandId: string): Promise<IPublicBrandAnalytics | null> =>
    PublicService.getInstance().findPublicAnalytics(brandId),
);

export async function getPublicAnalytics(
  brandId: string,
): Promise<IPublicBrandAnalytics | null> {
  return readPublicAnalytics(brandId).catch(() => null);
}

async function getProfileReach(brandId: string) {
  try {
    const analytics = await readPublicAnalytics(brandId);
    // A null response means analytics are hidden. Never retry it via reach.
    return {
      hasAnalytics: analytics !== null,
      reach: analytics?.totals ?? null,
    };
  } catch {
    // When analytics is unavailable, the public totals may still be available.
    const reach = await PublicService.getInstance()
      .findPublicReach(brandId)
      .catch(() => null);
    return { hasAnalytics: false, reach };
  }
}

/**
 * The referral code for a handle's sign-up links. Unknown handles, an outage
 * and a creator without a code all read as null: the footer then offers a
 * plain sign-up, and the page is never blocked on it.
 */
export const getPublicReferralCodeBySlug = cache(
  async (slug: string): Promise<string | null> => {
    try {
      const brand = await getPublicBrandBySlug(slug);
      return brand ? await getPublicReferralCode(brand.id) : null;
    } catch {
      return null;
    }
  },
);

/**
 * How much of each kind a creator has published. A kind that fails to load
 * reads as none, so one slow listing never takes the profile down.
 */
export const getCreatorCounts = cache(
  async (brandId: string): Promise<CreatorTabCounts> => {
    const publicService = PublicService.getInstance();
    const mediaQuery = {
      brand: brandId,
      limit: 1,
      page: 1,
      scope: AssetScope.PUBLIC,
    };
    const listQuery = { brand: brandId, limit: 1, page: 1 };

    const [articles, images, posts, videos] = await Promise.allSettled([
      publicService.findPublicArticlesPage(listQuery),
      publicService.findPublicImagesPage(mediaQuery),
      publicService.findPublicPostsPage(listQuery),
      publicService.findPublicVideosPage(mediaQuery),
    ]);
    const total = (result: PromiseSettledResult<{ total: number }>): number =>
      result.status === 'fulfilled' ? result.value.total : 0;

    return {
      articles: total(articles),
      images: total(images),
      posts: total(posts),
      videos: total(videos),
    };
  },
);

/** The kind of a page that failed to load: empty, never an error. */
async function settledPage<T>(
  request: Promise<IPaginatedResponse<T>>,
  pageSize: number,
): Promise<IPaginatedResponse<T>> {
  try {
    return await request;
  } catch {
    return emptyPage<T>(pageSize);
  }
}

/**
 * One page of the creator's images or videos, newest first: the profile's
 * sections read the first page, the media's own view pages on. A page past the
 * end, because items were removed since they were counted, reads as the last one.
 */
export const getCreatorWall = cache(
  async (
    brandId: string,
    type: CreatorProfileTab,
    page: number,
  ): Promise<CreatorWallPage> => {
    const publicService = PublicService.getInstance();
    const mediaQuery = {
      brand: brandId,
      limit: CREATOR_PAGE_SIZE,
      page,
      scope: AssetScope.PUBLIC,
      sort: 'createdAt: -1',
    };
    const result =
      type === 'images'
        ? await settledPage(
            publicService.findPublicImagesPage(mediaQuery),
            CREATOR_PAGE_SIZE,
          )
        : await settledPage(
            publicService.findPublicVideosPage(mediaQuery),
            CREATOR_PAGE_SIZE,
          );
    if (result.total > 0 && page > result.totalPages) {
      return await getCreatorWall(brandId, type, result.totalPages);
    }
    // The gallery is a Client Component: it gets plain data, not models.
    return {
      ...result,
      items: toPlainMedia(result.items),
      kind: type,
    } as CreatorWallPage;
  },
);

/** Likes, comments and shares: what "top" ranks a post by. */
export function postEngagement(post: Post): number {
  return (
    (post.totalLikes ?? 0) + (post.totalComments ?? 0) + (post.totalShares ?? 0)
  );
}

/**
 * The profile's posts: the most engaged few, then the newest of the rest, so
 * no post shows twice. A post nobody reacted to is never "top"; a creator with
 * no reactions yet just shows their newest posts.
 */
export function pickPostHighlights(posts: readonly Post[]): {
  latest: Post[];
  top: Post[];
} {
  const top = posts
    .filter((post) => postEngagement(post) > 0)
    .sort((left, right) => postEngagement(right) - postEngagement(left))
    .slice(0, CREATOR_TOP_POSTS);
  const latest = posts
    .filter((post) => !top.includes(post))
    .slice(0, CREATOR_LATEST_POSTS);
  return { latest, top };
}

/**
 * What the profile leads with: its top and latest posts, and its latest
 * articles. A kind with nothing published is not asked for, and one that fails
 * to load reads as none.
 */
export const getCreatorHighlights = cache(
  async (
    brandId: string,
    counts: CreatorTabCounts,
  ): Promise<{ articles: Article[]; latest: Post[]; top: Post[] }> => {
    const publicService = PublicService.getInstance();
    const [posts, articles] = await Promise.all([
      counts.posts > 0
        ? settledPage(
            publicService.findPublicPostsPage({
              brand: brandId,
              limit: CREATOR_GALLERY_PAGE_SIZE,
              page: 1,
            }),
            CREATOR_GALLERY_PAGE_SIZE,
          )
        : null,
      counts.articles > 0
        ? settledPage(
            publicService.findPublicArticlesPage({
              brand: brandId,
              limit: CREATOR_LATEST_ARTICLES,
              page: 1,
              sortBy: 'publishedAt',
              sortOrder: 'desc',
            }),
            CREATOR_LATEST_ARTICLES,
          )
        : null,
    ]);
    const { latest, top } = pickPostHighlights((posts?.items ?? []) as Post[]);
    return { articles: (articles?.items ?? []) as Article[], latest, top };
  },
);

/**
 * Every page of a list, newest first, read in the API's largest pages. A page
 * that fails to load ends the list there, so one slow page never takes the
 * gallery down.
 */
export async function readAllPages<T>(
  readPage: (page: number) => Promise<IPaginatedResponse<T>>,
): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; page <= CREATOR_GALLERY_MAX_PAGES; page += 1) {
    const result = await settledPage(readPage(page), CREATOR_GALLERY_PAGE_SIZE);
    items.push(...result.items);
    if (page >= result.totalPages) {
      break;
    }
  }
  return items;
}

/**
 * Whether the profile has anything published. A profile
 * with nothing on it is thin content: it stays out of the index and the
 * sitemap until its first item is published. A listing that cannot be loaded
 * reads as "has content", so an outage never takes a real profile out of the
 * index.
 */
export const hasPublicContent = cache(
  async (brandId: string): Promise<boolean> => {
    const publicService = PublicService.getInstance();
    const mediaQuery = {
      brand: brandId,
      limit: 1,
      page: 1,
      scope: AssetScope.PUBLIC,
    };
    const totals: Record<
      keyof CreatorTabCounts,
      () => Promise<IPaginatedResponse<unknown>>
    > = {
      articles: () =>
        publicService.findPublicArticlesPage({
          brand: brandId,
          limit: 1,
          page: 1,
        }),
      images: () => publicService.findPublicImagesPage(mediaQuery),
      posts: () =>
        publicService.findPublicPostsPage({
          brand: brandId,
          limit: 1,
          page: 1,
        }),
      videos: () => publicService.findPublicVideosPage(mediaQuery),
    };
    const results = await Promise.allSettled(
      Object.values(totals).map((read) => read()),
    );

    return results.some(
      (result) => result.status === 'rejected' || result.value.total > 0,
    );
  },
);

/** The brand, its lifetime reach and how much of each kind it has published. */
export const getCreatorProfileData = cache(
  async (handle: string): Promise<CreatorProfileData | null> => {
    const brand = await getPublicBrandBySlug(handle);

    if (!brand) {
      return null;
    }

    const [counts, { hasAnalytics, reach }, isClaimable] = await Promise.all([
      getCreatorCounts(brand.id),
      getProfileReach(brand.id),
      fetchProfileClaimable(brand.id),
    ]);

    return {
      brand,
      counts,
      hasAnalytics,
      isClaimable,
      reach,
    };
  },
);

/** Turns `?page=` into a positive page number. */
export function resolveCreatorPage(rawPage: string | undefined): number {
  const parsed = Number.parseInt(rawPage ?? '1', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

/**
 * The kind `?type=` narrows the wall to. A value that is not a kind, or a kind
 * the creator has nothing in, shows everything.
 */
export function resolveCreatorType(
  rawType: string | undefined,
  counts: CreatorTabCounts,
): CreatorProfileTab | null {
  const type = CREATOR_PROFILE_TABS.find((tab) => tab === rawType);
  return type && counts[type] > 0 ? type : null;
}
