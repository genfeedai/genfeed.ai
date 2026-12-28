import { mediaCreatorHandle, type PublicMediaFacts } from '@data/public-media';
import { toPlainMedia } from '@data/public-media-transport';
import type {
  IImage,
  IPaginatedResponse,
  IVideo,
} from '@genfeedai/contracts/interfaces';
import type { Article } from '@genfeedai/models/content/article.model';
import type { Brand } from '@genfeedai/models/organization/brand.model';
import type {
  CommunityFeaturedMedia,
  CommunityPost,
  CommunityPostMedia,
} from '@props/content/creator.props';
import { PublicService } from '@services/external/public.service';
import { cache } from 'react';
import {
  pickHighlights,
  withCreators,
  withShownMedia,
} from './community-posts';

export const COMMUNITY_CREATOR_LIMIT = 12;
/** Creators on one page of the Creators page. */
export const COMMUNITY_DIRECTORY_PAGE_SIZE = 24;
/** Posts on one page of a community wall. */
const COMMUNITY_POSTS_PAGE_SIZE = 48;
/** Posts on the Discover page's wall, under the highlights. */
const DISCOVER_POSTS_LIMIT = 24;
/** The most creators one directory read returns. */
const DIRECTORY_READ_LIMIT = 100;
const LATEST_ARTICLE_LIMIT = 6;

export interface CommunityPageData {
  articles: Article[];
  creators: Brand[];
  featured: CommunityFeaturedMedia | null;
  highlights: CommunityPost[];
  posts: CommunityPost[];
}

export interface CommunityPostsPage {
  page: number;
  posts: CommunityPost[];
  total: number;
  totalPages: number;
}

/** `?page=3` reads page 3; anything else reads the first page. */
export function resolveCommunityPage(
  rawPage: string | string[] | undefined,
): number {
  const value = Array.isArray(rawPage) ? rawPage[0] : rawPage;
  const page = Number.parseInt(value ?? '1', 10);
  return Number.isFinite(page) && page > 0 ? page : 1;
}

function withSlug(brands: Brand[]): Brand[] {
  return brands.filter((brand) => Boolean(brand.slug));
}

/** Only the items the listing names a creator handle for. */
function withCreator<T extends PublicMediaFacts>(items: T[]): T[] {
  return items.filter((item) => Boolean(mediaCreatorHandle(item)));
}

/** Every public creator, featured ones first, with their pictures. */
const getCreatorDirectory = cache(async (): Promise<Brand[]> => {
  const { items } = await PublicService.getInstance().findPublicBrandsPage({
    limit: DIRECTORY_READ_LIMIT,
    page: 1,
    sortBy: 'highlighted',
  });
  return withSlug(items);
});

/**
 * One page of public posts across every creator, newest first, each post once
 * however many networks it went out on. With `media` only posts whose picture
 * or video can be shown are kept.
 */
export const getCommunityPostsPage = cache(
  async (
    page: number,
    media?: CommunityPostMedia,
  ): Promise<CommunityPostsPage> => {
    const [listing, directory] = await Promise.all([
      PublicService.getInstance().findPublicPostsPage({
        isGrouped: 'true',
        limit: COMMUNITY_POSTS_PAGE_SIZE,
        page,
        ...(media ? { media } : {}),
      }),
      getCreatorDirectory(),
    ]);
    const posts = withCreators(listing.items, directory);
    return {
      page: listing.page,
      posts: media ? withShownMedia(posts) : posts,
      total: listing.total,
      totalPages: listing.totalPages,
    };
  },
);

/**
 * The newest image or video an operator featured, a video first. The API
 * lists only featured work whose creator's profile is public, so when the
 * newest featured item's creator goes private the next one takes its place.
 */
async function loadFeaturedMedia(): Promise<CommunityFeaturedMedia | null> {
  const publicService = PublicService.getInstance();
  const featuredQuery = {
    hasPublicCreator: 'true',
    isHighlighted: 'true',
    limit: 1,
    page: 1,
    sortBy: 'newest',
  };
  const [videoPage, imagePage] = await Promise.allSettled([
    publicService.findPublicVideosPage(featuredQuery),
    publicService.findPublicImagesPage(featuredQuery),
  ]);
  const video = withCreator(
    videoPage.status === 'fulfilled' ? videoPage.value.items : [],
  )[0];
  const image = withCreator(
    imagePage.status === 'fulfilled' ? imagePage.value.items : [],
  )[0];
  const media = video ?? image;
  const handle = media ? mediaCreatorHandle(media) : undefined;
  if (!media || !handle) {
    return null;
  }
  return {
    handle,
    kind: video ? 'video' : 'image',
    media: toPlainMedia([media])[0] as IImage | IVideo,
  };
}

/**
 * One page of the Creators page: every public creator, highlighted ones
 * first, so paging through reaches everyone exactly once. A failed listing
 * reads as an empty first page.
 */
export const getCommunityCreatorsPage = cache(
  async (page: number): Promise<IPaginatedResponse<Brand>> => {
    const result = await PublicService.getInstance().findPublicBrandsPage({
      limit: COMMUNITY_DIRECTORY_PAGE_SIZE,
      page,
      sortBy: 'highlighted',
    });
    return { ...result, items: withSlug(result.items) };
  },
);

/**
 * The community page: the work that leads it, the creators, the newest posts
 * with a picture or video, and the newest articles. Every listing degrades to
 * empty on its own.
 */
export const getCommunityPageData = cache(
  async (): Promise<CommunityPageData> => {
    const [creators, articles, wall, featured] = await Promise.allSettled([
      getCreatorDirectory(),
      PublicService.getInstance().findPublicArticlesPage({
        limit: LATEST_ARTICLE_LIMIT,
        page: 1,
        sortBy: 'publishedAt',
        sortOrder: 'desc',
      }),
      getCommunityPostsPage(1, 'any'),
      loadFeaturedMedia(),
    ]);
    const posts = wall.status === 'fulfilled' ? wall.value.posts : [];
    const lead = featured.status === 'fulfilled' ? featured.value : null;
    // An operator's pick leads the page; without one the most viewed posts do.
    const highlights = lead ? [] : pickHighlights(posts);

    return {
      articles: articles.status === 'fulfilled' ? articles.value.items : [],
      creators:
        creators.status === 'fulfilled'
          ? creators.value.slice(0, COMMUNITY_CREATOR_LIMIT)
          : [],
      featured: lead,
      highlights,
      posts: posts
        .filter((item) => !highlights.includes(item))
        .slice(0, DISCOVER_POSTS_LIMIT),
    };
  },
);
