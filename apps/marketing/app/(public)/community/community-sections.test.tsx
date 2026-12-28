import type { IPaginatedResponse } from '@genfeedai/contracts/interfaces';
import type { Brand } from '@models/organization/brand.model';
import { render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const findPublicBrandsPage =
  vi.fn<
    (query: {
      limit: number;
      page: number;
      sortBy?: string;
    }) => Promise<IPaginatedResponse<Brand>>
  >();
const findPublicPostsPage = vi.fn();

vi.mock('@services/external/public.service', () => ({
  PublicService: {
    getInstance: () => ({
      findPublicBrandsPage,
      findPublicPostsPage,
    }),
  },
}));

vi.mock('@web-components/home/_footer', () => ({
  default: () => null,
}));

const { default: CommunityCreatorsPage } = await import('./creators/page');
const { default: CommunityVideosPage } = await import('./videos/page');
const { default: CommunityImagesPage } = await import('./images/page');
const { default: CommunityPostsPage } = await import('../posts/page');
// Section pages hand their query to this async part, which a client render
// cannot await, so the tests render it directly.
const { default: CommunityPostsSection } = await import(
  './community-posts-section'
);

function emptyPage<T>(): IPaginatedResponse<T> {
  return {
    hasNext: false,
    hasPrevious: false,
    items: [],
    page: 1,
    pageSize: 6,
    total: 0,
    totalPages: 1,
  };
}

const SHAYLA = { id: 'brand-1', label: 'Shayla', slug: 'shayla' } as Brand;
const ACME = { id: 'brand-2', label: 'Acme', slug: 'acme' } as Brand;
const NOVA = { id: 'brand-3', label: 'Nova', slug: 'nova' } as Brand;

/**
 * Like the API: highlighted creators first, then the rest, two a page.
 * Shayla is highlighted.
 */
const DIRECTORY = [SHAYLA, ACME, NOVA];
const DIRECTORY_PAGE_SIZE = 2;

beforeEach(() => {
  vi.clearAllMocks();
  findPublicBrandsPage.mockImplementation(async ({ page }) => {
    const totalPages = Math.ceil(DIRECTORY.length / DIRECTORY_PAGE_SIZE);
    return {
      hasNext: page < totalPages,
      hasPrevious: page > 1,
      items: DIRECTORY.slice(
        (page - 1) * DIRECTORY_PAGE_SIZE,
        page * DIRECTORY_PAGE_SIZE,
      ),
      page,
      pageSize: DIRECTORY_PAGE_SIZE,
      total: DIRECTORY.length,
      totalPages,
    };
  });
  findPublicPostsPage.mockResolvedValue(emptyPage());
});

async function renderCreators(page?: string): Promise<void> {
  render(
    (await CommunityCreatorsPage({
      searchParams: Promise.resolve(page ? { page } : {}),
    })) as ReactElement,
  );
}

function creatorNames(): (string | null)[] {
  return screen
    .getAllByRole('heading', { level: 3 })
    .map((heading) => heading.textContent);
}

describe('community creators page', () => {
  it('lists the first page of creators, highlighted creators first', async () => {
    await renderCreators();

    expect(creatorNames()).toEqual(['Shayla', 'Acme']);
    expect(screen.getByText('3 creators')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /next/i })).toHaveAttribute(
      'href',
      '?page=2',
    );
    expect(
      within(screen.getByRole('navigation', { name: 'Community' })).getByRole(
        'link',
        { name: 'Creators' },
      ),
    ).toHaveAttribute('aria-current', 'page');
  });

  it('reaches the creators past the first page', async () => {
    await renderCreators('2');

    expect(creatorNames()).toEqual(['Nova']);
  });

  it.each([['abc'], ['0']])('reads page %j as the first page', async (page) => {
    await renderCreators(page);

    expect(creatorNames()).toEqual(['Shayla', 'Acme']);
  });
});

type SectionPage = typeof CommunityVideosPage;

async function renderSection(Page: SectionPage, page?: string): Promise<void> {
  const section = Page({
    searchParams: Promise.resolve(page ? { page } : {}),
  }) as ReactElement<Parameters<typeof CommunityPostsSection>[0]>;
  render(await CommunityPostsSection(section.props));
}

/** An uploaded reel: media a creator never marked public in the Library. */
function reel(id: string, brand: Brand, ingredientUrl?: string) {
  return {
    brand: { id: brand.id, slug: brand.slug },
    createdAt: '2026-12-27T00:00:00.000Z',
    id,
    ingredients: [
      {
        category: 'VIDEO',
        id: `media-${id}`,
        ingredientUrl,
        status: 'UPLOADED',
      },
    ],
    label: id,
    platform: 'instagram',
  };
}

describe('community post walls', () => {
  it.each([
    ['videos', CommunityVideosPage, 'Videos', { media: 'video' }],
    ['images', CommunityImagesPage, 'Images', { media: 'image' }],
    ['posts', CommunityPostsPage, 'Posts', {}],
  ])(
    '%s asks for its own posts, each once, and marks its tab',
    async (_, Page, title, query) => {
      await renderSection(Page, '2');

      expect(findPublicPostsPage).toHaveBeenCalledWith({
        isGrouped: 'true',
        limit: 48,
        page: 2,
        ...query,
      });
      expect(
        screen.getByRole('heading', { level: 1, name: title }),
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole('navigation', { name: 'Community' })).getByRole(
          'link',
          { name: title },
        ),
      ).toHaveAttribute('aria-current', 'page');
    },
  );

  it('shows uploaded media from a public post, linked to that post', async () => {
    findPublicPostsPage.mockResolvedValue({
      ...emptyPage(),
      items: [reel('padel', ACME, 'https://cdn.example.com/padel.mp4')],
      total: 1,
    });

    await renderSection(CommunityVideosPage);

    expect(
      screen.getByRole('link', { name: 'Instagram: padel' }),
    ).toHaveAttribute('href', '/@acme/posts/padel');
    expect(screen.queryByText('Nothing here yet')).not.toBeInTheDocument();
  });

  it('leaves out a video whose public copy is not ready yet', async () => {
    findPublicPostsPage.mockResolvedValue({
      ...emptyPage(),
      items: [reel('preparing', ACME)],
      total: 1,
    });

    await renderSection(CommunityVideosPage);

    expect(screen.queryByRole('link', { name: /preparing/ })).toBeNull();
  });

  it('says how to appear when there are no public videos', async () => {
    await renderSection(CommunityVideosPage);

    expect(screen.getByText('Nothing here yet')).toBeInTheDocument();
  });
});
