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

vi.mock('@public/models/models-loader', () => ({
  getPublicModels: async () => null,
}));

vi.mock('@data/public-views', () => ({
  trackPublicView: async () => null,
}));

vi.mock('@services/external/public.service', () => ({
  PublicService: {
    getInstance: () => ({
      findPublicArticlesPage,
      findPublicImagesPage,
      findPublicPostsPage,
      findPublicProfileBySlug,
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
  getCreatorProfileData,
  getCreatorWall,
  getPublicBrandBySlug,
  getPublicReferralCodeBySlug,
  resolveCreatorPlatform,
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
  const counts = { articles: 12, images: 0, posts: 3, videos: 0 };

  it('narrows the wall only to a kind the creator has published', () => {
    expect(resolveCreatorType('articles', counts)).toBe('articles');
    expect(resolveCreatorType('videos', counts)).toBeNull();
    expect(resolveCreatorType('everything', counts)).toBeNull();
    expect(resolveCreatorType(undefined, counts)).toBeNull();
  });
});

describe('the posts platform filter', () => {
  const socials = [
    {
      handle: 'acme',
      platform: 'instagram',
      url: 'https://instagram.com/acme',
    },
    { handle: 'acme', platform: 'tiktok', url: 'https://tiktok.com/@acme' },
  ] as Brand['socials'];

  it('narrows the posts only to a platform the creator connected', () => {
    const connected = brand({ socials });

    expect(resolveCreatorPlatform('instagram', connected)).toBe('instagram');
    expect(resolveCreatorPlatform('youtube', connected)).toBeNull();
    expect(resolveCreatorPlatform(undefined, connected)).toBeNull();
    expect(resolveCreatorPlatform('instagram', brand())).toBeNull();
  });
});

describe('getCreatorWall', () => {
  const older = {
    ...ARTICLE,
    id: 'a-older',
    publishedAt: '2026-10-15T00:00:00.000Z',
  };

  it('lists one platform’s posts for the brand, page by page', async () => {
    const filtered = page([POST], 1);
    findPublicPostsPage.mockResolvedValue(filtered);

    const wall = await getCreatorWall('brand-1', 'posts', 2, 'instagram');

    expect(findPublicPostsPage).toHaveBeenCalledWith({
      brand: 'brand-1',
      limit: 20,
      page: 2,
      platform: 'instagram',
    });
    expect(wall).toMatchObject({ kind: 'feed', total: 1 });
  });

  it('lists the articles newest first', async () => {
    findPublicArticlesPage.mockResolvedValue(
      page([ARTICLE, older] as Article[], 2),
    );

    const wall = await getCreatorWall('brand-1', 'articles', 1, null);

    expect(findPublicArticlesPage).toHaveBeenCalledWith({
      brand: 'brand-1',
      limit: 20,
      page: 1,
      sortBy: 'publishedAt',
      sortOrder: 'desc',
    });
    expect(
      wall.kind === 'feed' &&
        wall.items.map((item) => item.kind === 'article' && item.article.id),
    ).toEqual(['a1', 'a-older']);
  });

  it('reads a failed list as empty instead of failing the view', async () => {
    findPublicPostsPage.mockRejectedValue(new Error('posts down'));

    const wall = await getCreatorWall('brand-1', 'posts', 1, null);

    expect(wall.kind === 'feed' && wall.items.length).toBe(0);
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
      searchParams: Promise.resolve({ type: 'articles' }),
    });

    expect(meta.title).toBe('Articles by Acme Studio (@acme) | Genfeed.ai');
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
  it('shows the creator with a section per kind of work and no tabs', async () => {
    render(await CreatorProfile({ handle: 'acme', page: 1 }));

    expect(
      screen.getByRole('heading', { level: 1, name: 'Acme Studio' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('navigation', { name: 'Profile sections' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Posts' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Articles' })).toBeVisible();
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
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeVisible();
  });

  it('shows at most six of a kind and links the rest to its own view', async () => {
    const articles = Array.from({ length: 8 }, (_, index) => ({
      ...ARTICLE,
      id: `a${index}`,
      label: `Article ${index}`,
      slug: `article-${index}`,
    })) as Article[];
    findPublicArticlesPage.mockResolvedValue(page(articles, 8));

    render(await CreatorProfile({ handle: 'acme', page: 1 }));

    const articleTiles = screen
      .getAllByRole('link')
      .filter((link) =>
        (link.getAttribute('href') ?? '').startsWith('/@acme/articles/'),
      );
    expect(articleTiles).toHaveLength(6);
    expect(
      screen.getByRole('link', { name: 'View more articles' }),
    ).toHaveAttribute('href', '/@acme?type=articles');
    expect(
      screen.queryByRole('link', { name: 'View more posts' }),
    ).not.toBeInTheDocument();
  });

  it('says so when the creator has published nothing', async () => {
    findPublicArticlesPage.mockResolvedValue(EMPTY);
    findPublicPostsPage.mockResolvedValue(EMPTY);

    render(await CreatorProfile({ handle: 'acme', page: 1 }));

    expect(screen.getByText('Nothing here yet')).toBeVisible();
  });

  it('says so, and keeps the tabs, when a kind view has nothing to show', async () => {
    findPublicArticlesPage.mockResolvedValue(page([], 12));

    render(await CreatorProfile({ handle: 'acme', page: 1, type: 'articles' }));

    expect(screen.getByText('Nothing to show here')).toBeVisible();
    expect(
      within(
        screen.getByRole('navigation', { name: 'Profile sections' }),
      ).getByRole('link', { name: 'Articles 12' }),
    ).toBeVisible();
  });

  it('shows only articles when the wall is narrowed to them', async () => {
    render(await CreatorProfile({ handle: 'acme', page: 1, type: 'articles' }));

    const tabs = screen.getByRole('navigation', { name: 'Profile sections' });
    expect(
      within(tabs).getByRole('link', { name: 'Articles 12' }),
    ).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: /Launch week/ })).toBeVisible();
    expect(
      screen.queryByRole('link', { name: /Shipping the creator profile/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/12 articles/i)).not.toBeInTheDocument();
  });

  it('shows the profile for a kind the creator has not published', async () => {
    render(await CreatorProfile({ handle: 'acme', page: 1, type: 'videos' }));

    expect(
      screen.queryByRole('navigation', { name: 'Profile sections' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Posts' })).toBeVisible();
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
      searchParams: Promise.resolve({ page: '2', type: 'articles' }),
    })) as ReactElement<{ handle: string; page: number; type: string }>;

    expect(element.props).toMatchObject({
      handle: 'acme',
      page: 2,
      type: 'articles',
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
