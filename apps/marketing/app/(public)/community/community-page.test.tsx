import type { IPaginatedResponse } from '@genfeedai/contracts/interfaces';
import type { Article } from '@models/content/article.model';
import type { Brand } from '@models/organization/brand.model';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const findPublicBrandsPage = vi.fn<() => Promise<IPaginatedResponse<Brand>>>();
const findPublicPostsPage = vi.fn();
const findPublicArticlesPage =
  vi.fn<() => Promise<IPaginatedResponse<Article>>>();
const findPublicVideosPage = vi.fn();
const findPublicImagesPage = vi.fn();

vi.mock('@services/external/public.service', () => ({
  PublicService: {
    getInstance: () => ({
      findPublicArticlesPage,
      findPublicBrandsPage,
      findPublicImagesPage,
      findPublicPostsPage,
      findPublicVideosPage,
    }),
  },
}));

vi.mock('@public/models/models-loader', () => ({
  getPublicModels: async () => null,
}));

vi.mock('@web-components/home/_footer', () => ({
  default: () => null,
}));

vi.mock('@ui/lazy/masonry/LazyMasonry', () => ({
  LazyMasonryImage: () => <span>image tile</span>,
  LazyMasonryVideo: () => <span>video tile</span>,
}));

const { default: CommunityPage } = await import('./page');

function page<T>(items: T[]): IPaginatedResponse<T> {
  return {
    hasNext: false,
    hasPrevious: false,
    items,
    page: 1,
    pageSize: 6,
    total: items.length,
    totalPages: 1,
  };
}

const CREATOR = {
  description: 'Founder of the network.',
  id: 'brand-1',
  label: 'Shayla',
  slug: 'shayla',
} as Brand;

const ARTICLE = {
  brand: { slug: 'shayla' },
  id: 'a1',
  label: 'Building in public',
  publishedAt: '2026-11-01T00:00:00.000Z',
  slug: 'building-in-public',
} as Article;

function post(id: string, slug: string, totalViews: number) {
  return {
    brand: { id: slug === 'shayla' ? 'brand-1' : `brand-${slug}`, slug },
    createdAt: '2026-12-01T00:00:00.000Z',
    id,
    ingredients: [
      {
        category: 'IMAGE',
        id: `media-${id}`,
        ingredientUrl: `https://cdn.example.com/${id}.png`,
        status: 'UPLOADED',
      },
    ],
    label: id,
    platform: 'twitter',
    totalViews,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  findPublicBrandsPage.mockResolvedValue(page([CREATOR]));
  findPublicPostsPage.mockResolvedValue(page([]));
  findPublicArticlesPage.mockResolvedValue(page([ARTICLE]));
  findPublicVideosPage.mockResolvedValue(page([]));
  findPublicImagesPage.mockResolvedValue(page([]));
});

async function renderPage(): Promise<void> {
  render((await CommunityPage()) as ReactElement);
}

describe('community page', () => {
  it('links creators and their articles to their profiles', async () => {
    await renderPage();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Community' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Shayla/ })).toHaveAttribute(
      'href',
      '/@shayla',
    );
    expect(
      screen.getByRole('link', { name: /Building in public/ }),
    ).toHaveAttribute('href', '/@shayla/articles/building-in-public');
  });

  it('leads with the most viewed post and shows the rest once each on the wall', async () => {
    findPublicPostsPage.mockResolvedValue(
      page([
        post('quiet', 'shayla', 3),
        post('hit', 'shayla', 900),
        post('other', 'koro', 40),
      ]),
    );

    await renderPage();

    const highlights = screen.getByRole('region', { name: 'Highlights' });
    expect(
      within(highlights)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['hit', 'other']);
    expect(
      within(highlights).getByRole('link', { name: 'hit, by Shayla' }),
    ).toHaveAttribute('href', '/@shayla/posts/hit');
    expect(screen.getByRole('link', { name: 'X: quiet' })).toHaveAttribute(
      'href',
      '/@shayla/posts/quiet',
    );
    expect(screen.queryByRole('link', { name: 'X: hit' })).toBeNull();
  });

  it('asks for an image as wide as its tile, with two highlights or three', async () => {
    const sizes = () =>
      [
        ...screen
          .getByRole('region', { name: 'Highlights' })
          .querySelectorAll('li img[sizes]'),
      ].map((image) => image.getAttribute('sizes'));
    const wide = '(min-width: 768px) 50vw, 100vw';
    const narrow = '(min-width: 768px) 25vw, 50vw';
    const posts = [post('one', 'shayla', 9), post('two', 'koro', 8)];

    findPublicPostsPage.mockResolvedValue(page(posts));
    await renderPage();
    expect(sizes()).toEqual([wide, wide]);

    cleanup();
    findPublicPostsPage.mockResolvedValue(
      page([...posts, post('three', 'nora', 7)]),
    );
    await renderPage();
    expect(sizes()).toEqual([wide, narrow, narrow]);
  });

  it('keeps the upper part of a featured clip, where faces are, when it crops', async () => {
    const clip = post('clip', 'shayla', 9);
    clip.ingredients = [
      {
        ...clip.ingredients[0],
        category: 'VIDEO',
        ingredientUrl: 'https://cdn.example.com/clip.mp4',
      },
    ];
    findPublicPostsPage.mockResolvedValue(page([clip]));

    await renderPage();

    expect(
      screen.getByRole('region', { name: 'Highlights' }).querySelector('video'),
    ).toHaveClass('object-cover', 'object-[50%_25%]');
  });

  it('leads with the video an operator featured, linked to its creator', async () => {
    findPublicVideosPage.mockImplementation(
      async (query?: { isHighlighted?: string }) =>
        page(
          query?.isHighlighted === 'true'
            ? [
                {
                  brand: { id: 'brand-1', slug: 'shayla' },
                  id: 'v1',
                  model: 'flux-video',
                },
              ]
            : [],
        ),
    );

    await renderPage();

    const hero = screen.getByRole('region', { name: 'Made by @shayla' });
    expect(within(hero).getByText('Featured video')).toBeInTheDocument();
    expect(within(hero).getByText('video tile')).toBeInTheDocument();
    expect(within(hero).getByRole('link', { name: 'Watch' })).toHaveAttribute(
      'href',
      '/@shayla?type=videos',
    );
    expect(
      within(hero)
        .getByRole('link', { name: 'Recreate in Genfeed' })
        .getAttribute('href'),
    ).toContain(
      encodeURIComponent(
        'Make a video like the one featured on genfeed.ai/community',
      ).replaceAll('%20', '+'),
    );
  });

  it('features the newest featured work whose creator is still public', async () => {
    // Like the API: the newest featured video is from a creator who went
    // private, so a listing of public creators' work skips it.
    findPublicVideosPage.mockImplementation(
      async (query?: { hasPublicCreator?: string; isHighlighted?: string }) =>
        page(
          query?.isHighlighted !== 'true'
            ? []
            : query.hasPublicCreator === 'true'
              ? [{ brand: { id: 'brand-1', slug: 'shayla' }, id: 'v-older' }]
              : [{ brand: 'brand-9', id: 'v-newest' }],
        ),
    );

    await renderPage();

    expect(
      screen.getByRole('region', { name: 'Made by @shayla' }),
    ).toBeInTheDocument();
  });

  it.each([
    ['nothing is featured', []],
    ['the listing names no public creator', [{ brand: 'brand-9', id: 'v1' }]],
  ])('shows no featured hero when %s', async (_label, featured) => {
    findPublicVideosPage.mockImplementation(
      async (query?: { isHighlighted?: string }) =>
        page(query?.isHighlighted === 'true' ? featured : []),
    );

    await renderPage();

    expect(
      screen.queryByText(/^Featured (video|image)$/),
    ).not.toBeInTheDocument();
  });

  it('still renders the invitation when every listing fails', async () => {
    findPublicBrandsPage.mockRejectedValue(new Error('down'));
    findPublicPostsPage.mockRejectedValue(new Error('down'));
    findPublicArticlesPage.mockRejectedValue(new Error('down'));

    await renderPage();

    expect(
      screen.getByRole('link', { name: 'Claim your handle' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Latest articles')).not.toBeInTheDocument();
  });
});
