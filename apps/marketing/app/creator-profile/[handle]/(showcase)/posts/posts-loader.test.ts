import { beforeEach, describe, expect, it, vi } from 'vitest';

const findPublicPostsPage = vi.fn();

vi.mock('@services/external/public.service', () => ({
  PublicService: { getInstance: () => ({ findPublicPostsPage }) },
}));

import { getCreatorPosts } from './posts-loader';

function postsPage(ids: string[], page: number, totalPages: number) {
  return {
    hasNext: page < totalPages,
    hasPrevious: page > 1,
    items: ids.map((id) => ({ id })),
    page,
    pageSize: 100,
    total: 0,
    totalPages,
  };
}

describe('getCreatorPosts', () => {
  beforeEach(() => {
    findPublicPostsPage.mockReset();
  });

  it('reads every page of the creator’s posts, in the API’s largest pages', async () => {
    findPublicPostsPage
      .mockResolvedValueOnce(postsPage(['p1', 'p2'], 1, 2))
      .mockResolvedValueOnce(postsPage(['p3'], 2, 2));

    const posts = await getCreatorPosts('brand-two-pages');

    expect(posts.map((post) => post.id)).toEqual(['p1', 'p2', 'p3']);
    expect(findPublicPostsPage).toHaveBeenNthCalledWith(1, {
      brand: 'brand-two-pages',
      limit: 100,
      page: 1,
    });
    expect(findPublicPostsPage).toHaveBeenNthCalledWith(2, {
      brand: 'brand-two-pages',
      limit: 100,
      page: 2,
    });
  });

  it('is empty, not an error, when the posts cannot be loaded', async () => {
    findPublicPostsPage.mockRejectedValue(new Error('down'));

    await expect(getCreatorPosts('brand-down')).resolves.toEqual([]);
  });
});
