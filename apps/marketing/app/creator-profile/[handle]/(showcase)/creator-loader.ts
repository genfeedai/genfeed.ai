import { AssetScope } from '@genfeedai/contracts';
import {
  CREATOR_PROFILE_TABS,
  type CreatorProfileTab,
} from '@genfeedai/contracts/constants';
import type {
  IPaginatedResponse,
  IPublicBrandReach,
} from '@genfeedai/contracts/interfaces';
import type { Article } from '@models/content/article.model';
import type { Post } from '@models/content/post.model';
import type { Image as ImageModel } from '@models/ingredients/image.model';
import type { Video } from '@models/ingredients/video.model';
import type { Brand } from '@models/organization/brand.model';
import type {
  CreatorFeedItem,
  CreatorTabCounts,
} from '@props/content/creator.props';
import { PublicService } from '@services/external/public.service';
import { cache } from 'react';

/** Tiles per page of the wall. */
export const CREATOR_PAGE_SIZE = 20;

/**
 * The most items the public API returns for one list in one request
 * (`BaseQueryDto` caps `limit` at 100). The mixed wall merges two lists, so
 * the newest page N needs N pages of each; the cap is how deep that can go.
 */
const MAX_LIST_DEPTH = 100;

export interface CreatorProfileData {
  brand: Brand;
  counts: CreatorTabCounts;
  /** Lifetime totals; null when the API has none or could not answer. */
  reach: IPublicBrandReach | null;
}

/** One page of the wall: posts and articles mixed, or a single kind. */
export type CreatorWallPage =
  | {
      items: CreatorFeedItem[];
      kind: 'feed';
      page: number;
      total: number;
      totalPages: number;
    }
  | {
      items: ImageModel[];
      kind: 'images';
      page: number;
      total: number;
      totalPages: number;
    }
  | {
      items: Video[];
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

/** The creator's lifetime totals, or null when there are none to show. */
export const getPublicReach = cache(
  async (brandId: string): Promise<IPublicBrandReach | null> => {
    try {
      return await PublicService.getInstance().findPublicReach(brandId);
    } catch {
      return null;
    }
  },
);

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

function postedAt(item: { createdAt?: string; publishedAt?: string }): string {
  return item.publishedAt ?? item.createdAt ?? '';
}

/**
 * One page of the creator's wall. With no kind it is posts and articles in
 * one list, newest first: page N takes the newest N pages of each list,
 * merges them and keeps the Nth slice, so the order is the same on every page.
 * A kind (or a platform for posts) reads that one list a page at a time.
 */
export const getCreatorWall = cache(
  async (
    brandId: string,
    counts: CreatorTabCounts,
    type: CreatorProfileTab | null,
    page: number,
    platform: string | null,
  ): Promise<CreatorWallPage> => {
    const publicService = PublicService.getInstance();
    const mediaQuery = {
      brand: brandId,
      limit: CREATOR_PAGE_SIZE,
      page,
      scope: AssetScope.PUBLIC,
      sort: 'createdAt: -1',
    };

    if (type === 'images' || type === 'videos') {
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
      return { ...result, kind: type } as CreatorWallPage;
    }

    if (type === 'posts' || type === 'articles') {
      const result =
        type === 'posts'
          ? await settledPage(
              publicService.findPublicPostsPage({
                brand: brandId,
                limit: CREATOR_PAGE_SIZE,
                page,
                ...(platform ? { platform } : {}),
              }),
              CREATOR_PAGE_SIZE,
            )
          : await settledPage(
              publicService.findPublicArticlesPage({
                brand: brandId,
                limit: CREATOR_PAGE_SIZE,
                page,
                sortBy: 'publishedAt',
                sortOrder: 'desc',
              }),
              CREATOR_PAGE_SIZE,
            );
      const items: CreatorFeedItem[] =
        type === 'posts'
          ? (result.items as Post[]).map((post) => ({
              at: postedAt(post),
              kind: 'post',
              post,
            }))
          : (result.items as Article[]).map((article) => ({
              article,
              at: postedAt(article),
              kind: 'article',
            }));
      return {
        items,
        kind: 'feed',
        page: result.page,
        total: result.total,
        totalPages: result.totalPages,
      };
    }

    const total = counts.posts + counts.articles;
    const depth = Math.min(page * CREATOR_PAGE_SIZE, MAX_LIST_DEPTH);
    const [posts, articles] = await Promise.all([
      settledPage(
        publicService.findPublicPostsPage({
          brand: brandId,
          limit: depth,
          page: 1,
        }),
        depth,
      ),
      settledPage(
        publicService.findPublicArticlesPage({
          brand: brandId,
          limit: depth,
          page: 1,
          sortBy: 'publishedAt',
          sortOrder: 'desc',
        }),
        depth,
      ),
    ]);
    const merged: CreatorFeedItem[] = [
      ...posts.items.map(
        (post): CreatorFeedItem => ({
          at: postedAt(post),
          kind: 'post',
          post,
        }),
      ),
      ...articles.items.map(
        (article): CreatorFeedItem => ({
          article,
          at: postedAt(article),
          kind: 'article',
        }),
      ),
    ].sort((left, right) => right.at.localeCompare(left.at));
    const offset = (page - 1) * CREATOR_PAGE_SIZE;

    return {
      items: merged.slice(offset, offset + CREATOR_PAGE_SIZE),
      kind: 'feed',
      page,
      total,
      totalPages: creatorWallPageCount(total),
    };
  },
);

/**
 * Pages in the mixed wall. The merge reads the newest `MAX_LIST_DEPTH` of each
 * list, so the wall stops there; the Posts and Articles views page on.
 */
export function creatorWallPageCount(total: number): number {
  return Math.max(
    1,
    Math.min(
      Math.ceil(total / CREATOR_PAGE_SIZE),
      MAX_LIST_DEPTH / CREATOR_PAGE_SIZE,
    ),
  );
}

/**
 * Whether the profile, or one of its tabs, has anything published. A profile
 * with nothing on it is thin content: it stays out of the index and the
 * sitemap until its first item is published. A listing that cannot be loaded
 * reads as "has content", so an outage never takes a real profile out of the
 * index.
 */
export const hasPublicContent = cache(
  async (
    brandId: string,
    tab: CreatorProfileTab | null = null,
  ): Promise<boolean> => {
    const publicService = PublicService.getInstance();
    const mediaQuery = {
      brand: brandId,
      limit: 1,
      page: 1,
      scope: AssetScope.PUBLIC,
    };
    const totals: Record<
      CreatorProfileTab,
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
    const tabs = tab ? [tab] : (Object.keys(totals) as CreatorProfileTab[]);

    const results = await Promise.allSettled(
      tabs.map((kind) => totals[kind]()),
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

    const [counts, reach] = await Promise.all([
      getCreatorCounts(brand.id),
      getPublicReach(brand.id),
    ]);

    return { brand, counts, reach };
  },
);

/**
 * The platform a wall is narrowed to: `?platform=` counts only when the
 * creator has connected that platform, so a stray value shows every post.
 */
export function resolveCreatorPlatform(
  rawPlatform: string | undefined,
  brand: Brand,
): string | null {
  const platform = brand.socials?.find(
    (social) => social.platform === rawPlatform,
  )?.platform;
  return platform ?? null;
}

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
