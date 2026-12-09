import type { Brand } from '@models/organization/brand.model';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getPublicBrandBySlug = vi.hoisted(() => vi.fn());
const getCreatorPosts = vi.hoisted(() => vi.fn());
const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
);

vi.mock('next/navigation', () => ({ notFound }));
vi.mock('../creator-loader', () => ({ getPublicBrandBySlug }));
vi.mock('./posts-loader', () => ({ getCreatorPosts }));
vi.mock('@web-components/creator/CreatorWallTile', () => ({
  default: ({ post }: { post: { id: string; label: string } }) => (
    <a href={`/@vincentshipsit/posts/${post.id}`}>{post.label}</a>
  ),
}));
vi.mock('@web-components/profile/ProfileSubscribe', () => ({
  default: () => null,
}));

const { default: CreatorPostsPage } = await import('./page');

const brand = { id: 'brand-1', label: 'Vincent', slug: 'vincentshipsit' };

describe('CreatorPostsPage', () => {
  beforeEach(() => {
    getPublicBrandBySlug.mockReset();
    getCreatorPosts.mockReset();
    notFound.mockClear();
  });

  it('lists the creator’s posts under the handle, with no switch to articles', async () => {
    getPublicBrandBySlug.mockResolvedValue(brand as Brand);
    getCreatorPosts.mockResolvedValue([
      { id: 'post-1', label: 'Distribution is the job' },
      { id: 'post-2', label: 'Koro at the desk' },
    ]);

    render(
      await CreatorPostsPage({
        params: Promise.resolve({ handle: 'vincentshipsit' }),
      }),
    );

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Posts by Vincent',
    );
    // Posts and articles share one tile grid: two across on a phone, and a short last row fills the row.
    const tiles = screen.getByRole('link', { name: /Koro/ }).parentElement;
    expect(tiles?.className).toContain('flex-wrap');
    expect(tiles?.className).toContain('[&>*]:grow');
    expect(tiles?.className).toContain('lg:[&>*]:basis-');
    expect(
      screen
        .getByRole('link', { name: /Distribution is the job/ })
        .getAttribute('href'),
    ).toBe('/@vincentshipsit/posts/post-1');
    expect(
      screen.getAllByRole('link', { name: /Koro|Distribution/ }),
    ).toHaveLength(2);
    expect(
      screen.queryByRole('button', { name: /Articles/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('tab', { name: /Articles/ }),
    ).not.toBeInTheDocument();
  });

  it('says so when nothing is published yet', async () => {
    getPublicBrandBySlug.mockResolvedValue(brand as Brand);
    getCreatorPosts.mockResolvedValue([]);

    render(
      await CreatorPostsPage({
        params: Promise.resolve({ handle: 'vincentshipsit' }),
      }),
    );

    expect(screen.getByText('Nothing to show here')).toBeTruthy();
  });

  it('answers a 404 for a handle with no public profile', async () => {
    getPublicBrandBySlug.mockResolvedValue(null);

    await expect(
      CreatorPostsPage({ params: Promise.resolve({ handle: 'nobody' }) }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(notFound).toHaveBeenCalled();
  });
});
