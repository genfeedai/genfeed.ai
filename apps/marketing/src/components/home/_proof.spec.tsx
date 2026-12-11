import type { HomeProofData } from '@data/home-proof.data';
import { render, screen } from '@testing-library/react';
import CreatorArticleTile from '@web-components/creator/CreatorArticleTile';
import CreatorWallTile from '@web-components/creator/CreatorWallTile';
import { HomeProofFallback, HomeProofView } from '@web-components/home/_proof';
import { describe, expect, it } from 'vitest';

const BRAND = {
  id: 'brand-koro',
  logoUrl: 'https://cdn.genfeed.ai/avatars/koro.png',
  slug: 'koropompom',
} as HomeProofData['brands'][number]['brand'];

function post(id: string, overrides: Record<string, unknown> = {}) {
  return {
    createdAt: '2026-11-26T19:15:36.248Z',
    description: 'New hire at my desk',
    id,
    ingredients: [
      {
        category: 'image',
        id: `${id}-picture`,
        ingredientUrl: `https://cdn.genfeed.ai/${id}.png`,
        status: 'generated',
      },
    ],
    label: 'Koro sofa day carousel',
    platform: 'instagram',
    publishedAt: '2026-11-26T19:15:36.248Z',
    ...overrides,
  } as unknown as HomeProofData['brands'][number]['posts'][number];
}

const ARTICLE = {
  category: 'guides',
  coverImageUrl: undefined,
  id: 'article-1',
  label: 'The Content Abundance Era',
  readingTime: 6,
  slug: 'the-content-abundance-era',
} as unknown as HomeProofData['articles'][number];

function data(overrides: Partial<HomeProofData> = {}): HomeProofData {
  return {
    articleHandle: 'vincentshipsit',
    articles: [],
    brands: [{ brand: BRAND, handle: 'koropompom', posts: [post('post-one')] }],
    ...overrides,
  };
}

describe('HomeProofView', () => {
  it('draws a post with the profile tile, not a card of its own', () => {
    const { container: homepage } = render(<HomeProofView {...data()} />);
    const { container: profile } = render(
      <CreatorWallTile
        brand={BRAND}
        handle="koropompom"
        isCropped
        isMetricsHidden
        post={post('post-one')}
      />,
    );

    expect(profile.firstElementChild?.outerHTML).toBeTruthy();
    expect(homepage.innerHTML).toContain(
      profile.firstElementChild?.outerHTML ?? 'missing',
    );
  });

  it('leaves the likes, replies and reposts off the homepage wall', () => {
    render(
      <HomeProofView
        {...data({
          brands: [
            {
              brand: BRAND,
              handle: 'koropompom',
              posts: [post('post-one', { totalComments: 1, totalLikes: 4 })],
            },
          ],
        })}
      />,
    );

    expect(screen.queryByText(/like/)).not.toBeInTheDocument();
    expect(screen.queryByText(/comment/)).not.toBeInTheDocument();
  });

  it('draws an article with the profile article tile', () => {
    const { container: homepage } = render(
      <HomeProofView {...data({ articles: [ARTICLE] })} />,
    );
    const { container: profile } = render(
      <CreatorArticleTile
        article={ARTICLE}
        handle="vincentshipsit"
        isBylineVisible
      />,
    );

    expect(homepage.innerHTML).toContain(
      profile.firstElementChild?.outerHTML ?? 'missing',
    );
  });

  it('links a post to its page and loads its picture from the profile rendition', () => {
    const { container } = render(<HomeProofView {...data()} />);

    expect(
      screen
        .getByRole('link', { name: 'Instagram: Koro sofa day carousel' })
        .getAttribute('href'),
    ).toBe('/@koropompom/posts/post-one');
    expect(container.querySelector('img')?.getAttribute('src')).toBe(
      '/@koropompom/posts/post-one/media/post-one-picture/640.webp',
    );
  });

  it('shows who posted: the poster picture with the network on it, on the card', () => {
    render(<HomeProofView {...data()} />);

    expect(screen.getByText('@koropompom on Instagram')).toBeInTheDocument();
  });

  it('lays the tiles out on the profile grid, newest first, articles after', () => {
    const { container } = render(
      <HomeProofView
        {...data({
          articles: [ARTICLE],
          brands: [
            {
              brand: BRAND,
              handle: 'koropompom',
              posts: [
                post('older', { publishedAt: '2026-11-01T10:00:00.000Z' }),
                post('newer', { publishedAt: '2026-11-20T10:00:00.000Z' }),
              ],
            },
          ],
        })}
      />,
    );

    const links = Array.from(container.querySelectorAll('a')).map((link) =>
      link.getAttribute('href'),
    );
    expect(links).toEqual([
      '/@koropompom/posts/newer',
      '/@koropompom/posts/older',
      '/@vincentshipsit/articles/the-content-abundance-era',
    ]);
  });

  it('puts no title, description or button under a card', () => {
    render(<HomeProofView {...data()} />);

    expect(screen.queryByText(/^Open on/)).toBeNull();
    expect(screen.queryByText('Koro')).toBeNull();
  });

  it('renders nothing when there is nothing real to show', () => {
    const { container } = render(<HomeProofView {...data({ brands: [] })} />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe('HomeProofFallback', () => {
  it('reserves the #proof section with an accessible busy state while streaming', () => {
    render(<HomeProofFallback />);

    const fallback = screen.getByTestId('home-proof-fallback');
    expect(fallback).toHaveAttribute('id', 'proof');
    expect(fallback).toHaveAttribute('aria-busy', 'true');
  });
});
