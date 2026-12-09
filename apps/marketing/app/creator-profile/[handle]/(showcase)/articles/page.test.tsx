import type { Brand } from '@models/organization/brand.model';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getPublicBrandBySlug = vi.hoisted(() => vi.fn());
const getCreatorArticles = vi.hoisted(() => vi.fn());
const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
);

vi.mock('next/navigation', () => ({ notFound }));
vi.mock('../creator-loader', () => ({ getPublicBrandBySlug }));
vi.mock('./articles-loader', () => ({ getCreatorArticles }));
vi.mock('@web-components/creator/CreatorArticleTile', () => ({
  default: ({
    article,
    handle,
  }: {
    article: { id: string; label: string };
    handle: string;
  }) => <a href={`/@${handle}/articles/${article.id}`}>{article.label}</a>,
}));
vi.mock('@web-components/profile/ProfileSubscribe', () => ({
  default: () => null,
}));

const { default: CreatorArticlesPage } = await import('./page');

const brand = { id: 'brand-1', label: 'Vincent', slug: 'vincentshipsit' };

describe('CreatorArticlesPage', () => {
  beforeEach(() => {
    getPublicBrandBySlug.mockReset();
    getCreatorArticles.mockReset();
    notFound.mockClear();
  });

  it('lists the creator’s articles under the handle, with no switch to posts', async () => {
    getPublicBrandBySlug.mockResolvedValue(brand as Brand);
    getCreatorArticles.mockResolvedValue([
      { id: 'a-1', label: 'Distribution is the job' },
      { id: 'a-2', label: 'The Frontier Tax' },
    ]);

    const { container } = render(
      await CreatorArticlesPage({
        params: Promise.resolve({ handle: 'vincentshipsit' }),
      }),
    );

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Articles by Vincent',
    );
    // The articles sit on the same tile grid as posts: two across on a phone, and a short last row fills the row.
    const tiles = screen.getByRole('link', { name: /Frontier/ }).parentElement;
    expect(tiles?.className).toContain('flex-wrap');
    expect(tiles?.className).toContain('[&>*]:grow');
    expect(tiles?.className).toContain('lg:[&>*]:basis-');
    expect(container.querySelector('.columns-2')).toBeNull();
    expect(
      screen
        .getByRole('link', { name: /Distribution is the job/ })
        .getAttribute('href'),
    ).toBe('/@vincentshipsit/articles/a-1');
    expect(
      screen.getAllByRole('link', { name: /Frontier|Distribution/ }),
    ).toHaveLength(2);
    expect(
      screen.queryByRole('button', { name: /Posts/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('tab', { name: /Posts/ }),
    ).not.toBeInTheDocument();
  });

  it('says so when nothing is published yet', async () => {
    getPublicBrandBySlug.mockResolvedValue(brand as Brand);
    getCreatorArticles.mockResolvedValue([]);

    render(
      await CreatorArticlesPage({
        params: Promise.resolve({ handle: 'vincentshipsit' }),
      }),
    );

    expect(screen.getByText('Nothing to show here')).toBeTruthy();
  });

  it('answers a 404 for a handle with no public profile', async () => {
    getPublicBrandBySlug.mockResolvedValue(null);

    await expect(
      CreatorArticlesPage({ params: Promise.resolve({ handle: 'nobody' }) }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(notFound).toHaveBeenCalled();
  });
});
