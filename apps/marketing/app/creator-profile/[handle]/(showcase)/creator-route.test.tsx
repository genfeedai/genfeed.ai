import type { IPaginatedResponse } from '@genfeedai/contracts/interfaces';
import type { Article } from '@models/content/article.model';
import type { Post } from '@models/content/post.model';
import type { Brand } from '@models/organization/brand.model';
import { render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const findPublicProfileBySlug = vi.fn<() => Promise<Brand | null>>();
const findPublicArticlesPage =
  vi.fn<() => Promise<IPaginatedResponse<Article>>>();
const findPublicPostsPage = vi.fn<() => Promise<IPaginatedResponse<Post>>>();
const findPublicVideosPage = vi.fn();
const findPublicImagesPage = vi.fn();
const findPublicReferralCode = vi.fn<() => Promise<string | null>>();
const findPublicAnalytics = vi.fn();
const fetchProfileClaimable = vi.fn(async (_brandId: string) => false);

vi.mock('@public/models/models-loader', () => ({
  getPublicModels: async () => null,
}));

vi.mock('@data/profile-claim', () => ({
  fetchProfileClaimable: (brandId: string) => fetchProfileClaimable(brandId),
}));

vi.mock('@data/public-views', () => ({
  trackPublicView: async () => null,
}));

vi.mock('@web-components/profile/ProfileImages', () => ({
  default: ({ images }: { images: { id: string }[] }) => (
    <ul aria-label="Images">
      {images.map((image) => (
        <li key={image.id}>{image.id}</li>
      ))}
    </ul>
  ),
}));

vi.mock('@services/external/public.service', () => ({
  PublicService: {
    getInstance: () => ({
      findPublicAnalytics,
      findPublicArticlesPage,
      findPublicImagesPage,
      findPublicPostsPage,
      findPublicProfileBySlug,
      findPublicReach: async () => null,
      findPublicReferralCode,
      findPublicVideosPage,
    }),
  },
}));

const infoSpy = vi.fn();
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: infoSpy, warn: vi.fn() },
}));

const { default: CreatorProfilePage, generateMetadata } = await import(
  './page'
);
const { default: CreatorWallPage, generateMetadata: generateWallMetadata } =
  await import('./wall/page');
const {
  getCreatorHighlights,
  getCreatorProfileData,
  getCreatorWall,
  getPublicBrandBySlug,
  getPublicReferralCodeBySlug,
  pickPostHighlights,
  readAllPages,
  resolveCreatorType,
} = await import('./creator-loader');
const { CreatorProfile } = await import('./creator-view');

function page<T>(items: T[], total = items.length): IPaginatedResponse<T> {
  return {
    hasNext: false,
    hasPrevious: false,
    items,
    page: 1,
    pageSize: 6,
    total,
    totalPages: 1,
  };
}

const EMPTY = page([]);
const ARTICLE = {
  id: 'a1',
  label: 'Launch week',
  publishedAt: '2026-11-01T00:00:00.000Z',
  slug: 'launch-week',
  summary: 'What shipped.',
} as Article;
const POST = {
  createdAt: '2026-11-02T00:00:00.000Z',
  description: 'Shipping the creator profile today.',
  id: 'p1',
  platform: 'twitter',
} as Post;

/** A post with a reaction count, newest first when ids ascend. */
function reacted(id: string, likes: number): Post {
  return { ...POST, id, totalLikes: likes } as Post;
}

function brand(overrides: Partial<Brand> = {}): Brand {
  return {
    bannerUrl: 'https://cdn.genfeed.ai/banner.jpg',
    createdAt: '2025-07-14T00:00:00.000Z',
    description: 'We make things.',
    id: 'brand-1',
    label: 'Acme Studio',
    links: [],
    slug: 'acme',
    twitterHandle: 'acme',
    ...overrides,
  } as Brand;
}

beforeEach(() => {
  vi.clearAllMocks();
  findPublicProfileBySlug.mockResolvedValue(brand());
  findPublicArticlesPage.mockResolvedValue(page([ARTICLE], 12));
  findPublicPostsPage.mockResolvedValue(page([POST], 3));
  findPublicVideosPage.mockResolvedValue(EMPTY);
  findPublicImagesPage.mockResolvedValue(EMPTY);
  findPublicReferralCode.mockResolvedValue('owner2345xyz');
  findPublicAnalytics.mockResolvedValue({
    platforms: [],
    totals: { engagements: 0, followers: 0, views: 0 },
  });
});

describe('getPublicBrandBySlug', () => {
  it('throws on a service failure instead of returning null', async () => {
    findPublicProfileBySlug.mockRejectedValue(new Error('offline'));

    await expect(getPublicBrandBySlug('loader-fail')).rejects.toThrow(
      'offline',
    );
  });
});

describe('getPublicReferralCodeBySlug', () => {
  it('answers the owner code for a public handle', async () => {
    expect(await getPublicReferralCodeBySlug('code-ok')).toBe('owner2345xyz');
  });

  it('answers null for an unknown handle and for an outage', async () => {
    findPublicProfileBySlug.mockResolvedValueOnce(null);
    expect(await getPublicReferralCodeBySlug('code-unknown')).toBeNull();

    findPublicProfileBySlug.mockRejectedValueOnce(new Error('offline'));
    expect(await getPublicReferralCodeBySlug('code-offline')).toBeNull();
  });
});

describe('getCreatorProfileData', () => {
  it('counts every kind of public work', async () => {
    const data = await getCreatorProfileData('data-ok');

    expect(data?.brand).toMatchObject({ id: 'brand-1' });
    expect(data?.counts).toEqual({
      articles: 12,
      images: 0,
      posts: 3,
      videos: 0,
    });
  });

  it('offers the Analytics page only when the API serves it', async () => {
    await expect(
      getCreatorProfileData('data-analytics'),
    ).resolves.toMatchObject({ hasAnalytics: true });

    findPublicAnalytics.mockRejectedValue(new Error('route not deployed'));

    await expect(
      getCreatorProfileData('data-no-analytics'),
    ).resolves.toMatchObject({ hasAnalytics: false });
  });

  it('offers Claim this profile only while the API says it can be claimed', async () => {
    await expect(
      getCreatorProfileData('data-not-claimable'),
    ).resolves.toMatchObject({ isClaimable: false });

    fetchProfileClaimable.mockResolvedValueOnce(true);

    await expect(
      getCreatorProfileData('data-claimable'),
    ).resolves.toMatchObject({ isClaimable: true });
  });

  it('reads a failed listing as none and keeps the profile', async () => {
    findPublicArticlesPage.mockRejectedValue(new Error('articles down'));

    const data = await getCreatorProfileData('data-partial');

    expect(data?.counts).toMatchObject({ articles: 0, posts: 3 });
  });

  it('is null when no public brand has the handle', async () => {
    findPublicProfileBySlug.mockResolvedValue(null);

    await expect(getCreatorProfileData('data-missing')).resolves.toBeNull();
  });
});

describe('resolveCreatorType', () => {
  const counts = { articles: 12, images: 4, posts: 3, videos: 0 };

  it('narrows the wall only to a media kind the creator has published', () => {
    expect(resolveCreatorType('images', counts)).toBe('images');
    expect(resolveCreatorType('videos', counts)).toBeNull();
    // Posts and articles have pages of their own, not a view of the wall.
    expect(resolveCreatorType('articles', counts)).toBeNull();
    expect(resolveCreatorType('posts', counts)).toBeNull();
    expect(resolveCreatorType('everything', counts)).toBeNull();
    expect(resolveCreatorType(undefined, counts)).toBeNull();
  });
});

describe('getCreatorWall', () => {
  it('lists the brand’s public images newest first, page by page', async () => {
    findPublicImagesPage.mockResolvedValue(page([{ id: 'i1' }], 1));

    const wall = await getCreatorWall('brand-1', 'images', 2);

    expect(findPublicImagesPage).toHaveBeenCalledWith(
      expect.objectContaining({
        brand: 'brand-1',
        limit: 20,
        page: 2,
        sort: 'createdAt: -1',
      }),
    );
    expect(wall).toMatchObject({ items: [{ id: 'i1' }], kind: 'images' });
  });

  it('reads a failed list as empty instead of failing the view', async () => {
    findPublicVideosPage.mockRejectedValue(new Error('videos down'));

    const wall = await getCreatorWall('brand-1', 'videos', 1);

    expect(wall.items).toHaveLength(0);
  });
});

describe('pickPostHighlights', () => {
  it('leads with the most engaged posts and shows no post twice', () => {
    const posts = [
      reacted('p1', 0),
      reacted('p2', 5),
      reacted('p3', 40),
      reacted('p4', 0),
      reacted('p5', 12),
      reacted('p6', 0),
      reacted('p7', 0),
    ];

    const { latest, top } = pickPostHighlights(posts);

    expect(top.map((post) => post.id)).toEqual(['p3', 'p5', 'p2']);
    expect(latest.map((post) => post.id)).toEqual(['p1', 'p4', 'p6']);
  });

  it('never calls a post nobody reacted to "top"', () => {
    const { latest, top } = pickPostHighlights([
      reacted('p1', 0),
      reacted('p2', 0),
    ]);

    expect(top).toEqual([]);
    expect(latest.map((post) => post.id)).toEqual(['p1', 'p2']);
  });
});

describe('getCreatorHighlights', () => {
  it('reads the newest articles and enough posts to rank, only for kinds that exist', async () => {
    findPublicPostsPage.mockResolvedValue(
      page([reacted('p1', 0), reacted('p2', 9)], 2),
    );

    const highlights = await getCreatorHighlights('brand-highlights', {
      articles: 12,
      images: 0,
      posts: 2,
      videos: 0,
    });

    expect(findPublicPostsPage).toHaveBeenCalledWith({
      brand: 'brand-highlights',
      limit: 100,
      page: 1,
    });
    expect(findPublicArticlesPage).toHaveBeenCalledWith({
      brand: 'brand-highlights',
      limit: 3,
      page: 1,
      sortBy: 'publishedAt',
      sortOrder: 'desc',
    });
    expect(highlights.top.map((post) => post.id)).toEqual(['p2']);
    expect(highlights.latest.map((post) => post.id)).toEqual(['p1']);
    expect(highlights.articles).toHaveLength(1);
  });

  it('does not ask for a kind the creator has not published', async () => {
    await getCreatorHighlights('brand-no-posts', {
      articles: 0,
      images: 0,
      posts: 0,
      videos: 0,
    });

    expect(findPublicPostsPage).not.toHaveBeenCalled();
    expect(findPublicArticlesPage).not.toHaveBeenCalled();
  });

  it('reads a failed list as none', async () => {
    findPublicPostsPage.mockRejectedValue(new Error('posts down'));

    const highlights = await getCreatorHighlights('brand-posts-down', {
      articles: 12,
      images: 0,
      posts: 3,
      videos: 0,
    });

    expect(highlights.top).toEqual([]);
    expect(highlights.latest).toEqual([]);
    expect(highlights.articles).toHaveLength(1);
  });
});

describe('readAllPages', () => {
  it('reads every page of a list and stops at the last', async () => {
    const read = vi.fn(async (pageNumber: number) => ({
      ...page([`item-${pageNumber}`]),
      page: pageNumber,
      totalPages: 3,
    }));

    await expect(readAllPages(read)).resolves.toEqual([
      'item-1',
      'item-2',
      'item-3',
    ]);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('ends the list at a page that fails', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({ ...page(['a']), totalPages: 3 })
      .mockRejectedValueOnce(new Error('offline'));

    await expect(readAllPages(read)).resolves.toEqual(['a']);
  });
});

describe('generateMetadata', () => {
  it('shares the profile card under the @handle URL', async () => {
    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'acme' }),
    });

    expect(meta.title).toBe('Acme Studio (@acme) | Genfeed.ai');
    expect(meta.description).toBe(
      'We make things. Articles, posts, images and videos by Acme Studio on Genfeed.ai. Follow @acme for new content, made with Genfeed.',
    );
    expect(meta.alternates?.canonical).toBe('https://genfeed.ai/@acme');
    expect(meta.openGraph?.images).toEqual([
      expect.objectContaining({
        height: 630,
        url: 'https://genfeed.ai/@acme/og',
        width: 1200,
      }),
    ]);
    expect(meta.twitter?.creator).toBe('@acme');
    expect(meta.alternates?.types?.['application/rss+xml']).toBeTruthy();
  });

  it('titles a narrowed wall by its kind but names the profile as canonical and keeps it out of the index', async () => {
    const meta = await generateWallMetadata({
      params: Promise.resolve({ handle: 'acme' }),
      searchParams: Promise.resolve({ type: 'images' }),
    });

    expect(meta.title).toBe('Images by Acme Studio (@acme) | Genfeed.ai');
    expect(meta.alternates?.canonical).toBe('https://genfeed.ai/@acme');
    expect(meta.robots).toEqual({ follow: true, index: false });
  });

  it('keeps a later page of the wall out of the index', async () => {
    const meta = await generateWallMetadata({
      params: Promise.resolve({ handle: 'acme' }),
      searchParams: Promise.resolve({ page: '2' }),
    });

    expect(meta.robots).toEqual({ follow: true, index: false });
    expect(meta.alternates?.canonical).toBe('https://genfeed.ai/@acme');
  });

  it('indexes a profile that has published something', async () => {
    findPublicProfileBySlug.mockResolvedValue(brand({ id: 'brand-indexed' }));
    findPublicArticlesPage.mockResolvedValue(page([], 0));
    findPublicPostsPage.mockResolvedValue(page([POST], 1));

    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'indexed' }),
    });

    expect(meta.robots).toBeUndefined();
  });

  it('keeps a profile with nothing published out of the index but lets crawlers follow its links', async () => {
    findPublicProfileBySlug.mockResolvedValue(brand({ id: 'brand-empty' }));
    findPublicArticlesPage.mockResolvedValue(EMPTY);
    findPublicPostsPage.mockResolvedValue(EMPTY);

    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'empty' }),
    });

    expect(meta.robots).toEqual({ follow: true, index: false });
    expect(meta.alternates?.canonical).toBe('https://genfeed.ai/@acme');
  });

  it('keeps a profile indexable when a listing cannot be loaded', async () => {
    findPublicProfileBySlug.mockResolvedValue(brand({ id: 'brand-flaky' }));
    findPublicArticlesPage.mockResolvedValue(EMPTY);
    findPublicPostsPage.mockRejectedValue(new Error('offline'));

    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'flaky' }),
    });

    expect(meta.robots).toBeUndefined();
  });

  it('keeps an unknown handle out of the index', async () => {
    findPublicProfileBySlug.mockResolvedValue(null);

    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'meta-unknown' }),
    });

    expect(meta.robots).toEqual({ follow: false, index: false });
    expect(meta.openGraph).toBeUndefined();
  });

  it('degrades to handle-only metadata when the API is unreachable', async () => {
    findPublicProfileBySlug.mockRejectedValue(new Error('unreachable'));

    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'unreachable' }),
    });

    expect(meta.title).toBe('@unreachable | Genfeed.ai');
    expect(meta.openGraph).toBeUndefined();
    expect(infoSpy).toHaveBeenCalledWith(
      'GET /public/brands/unreachable degraded to fallback metadata',
      expect.objectContaining({ handle: 'unreachable' }),
    );
  });
});

describe('CreatorProfile', () => {
  it('shows the creator, the latest posts and the latest articles, and no tabs', async () => {
    render(await CreatorProfile({ handle: 'acme', page: 1 }));

    expect(
      screen.getByRole('heading', { level: 1, name: 'Acme Studio' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('navigation', { name: 'Profile sections' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Latest posts' })).toBeVisible();
    expect(
      screen.getByRole('heading', { name: 'Latest articles' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: 'Videos' }),
    ).not.toBeInTheDocument();

    const tiles = screen
      .getAllByRole('link')
      .filter((link) =>
        /\/(posts|articles)\//.test(link.getAttribute('href') ?? ''),
      );
    expect(tiles.map((link) => link.getAttribute('href'))).toEqual([
      '/@acme/posts/p1',
      '/@acme/articles/launch-week',
    ]);
    expect(screen.getByRole('button', { name: 'Share profile' })).toBeVisible();
  });

  it('puts the top posts first and sends the rest to /posts and /articles', async () => {
    const posts = [
      reacted('p1', 0),
      reacted('p2', 30),
      reacted('p3', 20),
      reacted('p4', 10),
      reacted('p5', 0),
      reacted('p6', 0),
      reacted('p7', 0),
    ];
    findPublicPostsPage.mockResolvedValue(page(posts, 7));
    const articles = Array.from({ length: 3 }, (_, index) => ({
      ...ARTICLE,
      id: `a${index}`,
      label: `Article ${index}`,
      slug: `article-${index}`,
    })) as Article[];
    findPublicArticlesPage.mockResolvedValue(page(articles, 12));

    render(await CreatorProfile({ handle: 'acme', page: 1 }));

    const hrefs = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href') ?? '');
    expect(hrefs.filter((href) => href.startsWith('/@acme/posts/'))).toEqual([
      '/@acme/posts/p2',
      '/@acme/posts/p3',
      '/@acme/posts/p4',
      '/@acme/posts/p1',
      '/@acme/posts/p5',
      '/@acme/posts/p6',
    ]);
    expect(
      hrefs.filter((href) => href.startsWith('/@acme/articles/')),
    ).toHaveLength(3);
    expect(screen.getByRole('heading', { name: 'Top posts' })).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'See all 7 posts' }),
    ).toHaveAttribute('href', '/@acme/posts');
    expect(
      screen.getByRole('link', { name: 'See all 12 articles' }),
    ).toHaveAttribute('href', '/@acme/articles');
  });

  it('has no See all button when everything is already shown', async () => {
    findPublicArticlesPage.mockResolvedValue(page([ARTICLE], 1));
    findPublicPostsPage.mockResolvedValue(page([POST], 1));

    render(await CreatorProfile({ handle: 'acme', page: 1 }));

    expect(
      screen.queryByRole('link', { name: /^See all/ }),
    ).not.toBeInTheDocument();
  });

  it('keeps the way to every post and article when the highlights cannot be loaded', async () => {
    findPublicProfileBySlug.mockResolvedValue(
      brand({ id: 'brand-highlights-down' }),
    );
    // The counts are read first, one item at a time; the highlights then fail.
    findPublicPostsPage
      .mockResolvedValueOnce(page([POST], 7))
      .mockRejectedValue(new Error('posts down'));
    findPublicArticlesPage
      .mockResolvedValueOnce(page([ARTICLE], 12))
      .mockRejectedValue(new Error('articles down'));

    render(await CreatorProfile({ handle: 'highlights-down', page: 1 }));

    expect(
      screen.getByRole('link', { name: 'See all 7 posts' }),
    ).toHaveAttribute('href', '/@acme/posts');
    expect(
      screen.getByRole('link', { name: 'See all 12 articles' }),
    ).toHaveAttribute('href', '/@acme/articles');
  });

  it('links to every post when all the loaded ones are top posts', async () => {
    findPublicProfileBySlug.mockResolvedValue(brand({ id: 'brand-top-only' }));
    findPublicPostsPage.mockResolvedValue(
      page([reacted('p1', 3), reacted('p2', 2)], 7),
    );

    render(await CreatorProfile({ handle: 'top-only', page: 1 }));

    expect(
      screen.getByRole('link', { name: 'See all 7 posts' }),
    ).toHaveAttribute('href', '/@acme/posts');
  });

  it('says so when the creator has published nothing', async () => {
    findPublicArticlesPage.mockResolvedValue(EMPTY);
    findPublicPostsPage.mockResolvedValue(EMPTY);

    render(await CreatorProfile({ handle: 'acme', page: 1 }));

    expect(screen.getByText('Nothing here yet')).toBeVisible();
  });

  it('shows only the images when the wall is narrowed to them, with the tabs', async () => {
    findPublicImagesPage.mockResolvedValue(page([{ id: 'img-1' }], 1));

    render(await CreatorProfile({ handle: 'acme', page: 1, type: 'images' }));

    const tabs = screen.getByRole('navigation', { name: 'Profile sections' });
    expect(
      within(tabs).getByRole('link', { name: 'Images 1' }),
    ).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('img-1')).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: 'Latest posts' }),
    ).not.toBeInTheDocument();
  });

  describe('when images are removed after they were counted', () => {
    /** The API: no items past the end, and the real number of pages. */
    function serveImages(byPage: Record<number, string>, totalPages: number) {
      findPublicImagesPage.mockImplementation(
        async ({ limit, page: number }: { limit: number; page: number }) =>
          limit === 1
            ? page([{ id: 'counted' }], 60)
            : {
                ...page(byPage[number] ? [{ id: byPage[number] }] : [], 21),
                page: number,
                totalPages,
              },
      );
    }

    it('shows the last page there is', async () => {
      findPublicProfileBySlug.mockResolvedValue(brand({ id: 'brand-shrunk' }));
      serveImages({ 1: 'img-first', 2: 'img-last' }, 2);

      render(
        await CreatorProfile({ handle: 'shrunk', page: 3, type: 'images' }),
      );

      expect(screen.getByText('img-last')).toBeVisible();
      expect(
        within(
          screen.getByRole('navigation', { name: /pagination/i }),
        ).getByText('2'),
      ).toHaveAttribute('aria-current', 'page');
    });

    it('does not stand in another page for one that failed to load', async () => {
      findPublicProfileBySlug.mockResolvedValue(brand({ id: 'brand-flaky' }));
      findPublicImagesPage.mockImplementation(
        async ({ limit, page: number }: { limit: number; page: number }) => {
          if (limit !== 1 && number === 3) {
            throw new Error('images down');
          }
          return page([{ id: 'img-first' }], 60);
        },
      );

      render(
        await CreatorProfile({ handle: 'wall-down', page: 3, type: 'images' }),
      );

      expect(screen.queryByText('img-first')).not.toBeInTheDocument();
    });
  });

  it('shows the profile for a kind the creator has not published', async () => {
    render(await CreatorProfile({ handle: 'acme', page: 1, type: 'videos' }));

    expect(
      screen.queryByRole('navigation', { name: 'Profile sections' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Latest posts' })).toBeVisible();
  });

  it('shows the profile for ?type=articles, which is a page of its own now', async () => {
    render(await CreatorProfile({ handle: 'acme', page: 1, type: 'articles' }));

    expect(
      screen.queryByRole('navigation', { name: 'Profile sections' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Latest articles' }),
    ).toBeVisible();
  });

  it('answers with a 404 when the handle is unknown or not public', async () => {
    findPublicProfileBySlug.mockResolvedValue(null);
    const element = (await CreatorProfilePage({
      params: Promise.resolve({ handle: 'route-missing' }),
    })) as ReactElement<{ handle: string }>;

    await expect(
      CreatorProfile({ handle: element.props.handle, page: 1 }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });

  it('renders a narrowed wall from the query it was reached with', async () => {
    const element = (await CreatorWallPage({
      params: Promise.resolve({ handle: 'acme' }),
      searchParams: Promise.resolve({ page: '2', type: 'images' }),
    })) as ReactElement<{ handle: string; page: number; type: string }>;

    expect(element.props).toMatchObject({
      handle: 'acme',
      page: 2,
      type: 'images',
    });
  });

  it('is not a page without a query, because the profile itself is at the handle', async () => {
    await expect(
      CreatorWallPage({
        params: Promise.resolve({ handle: 'acme' }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });
});
