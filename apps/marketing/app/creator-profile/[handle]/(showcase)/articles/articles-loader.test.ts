import { beforeEach, describe, expect, it, vi } from 'vitest';

const findPublicArticlesPage = vi.fn();

vi.mock('@services/external/public.service', () => ({
  PublicService: { getInstance: () => ({ findPublicArticlesPage }) },
}));

import { getCreatorArticles } from './articles-loader';

describe('getCreatorArticles', () => {
  beforeEach(() => {
    findPublicArticlesPage.mockReset();
  });

  it('reads every page of the creator’s articles, newest first', async () => {
    findPublicArticlesPage
      .mockResolvedValueOnce({ items: [{ id: 'a1' }], totalPages: 2 })
      .mockResolvedValueOnce({ items: [{ id: 'a2' }], totalPages: 2 });

    const articles = await getCreatorArticles('brand-articles');

    expect(articles.map((item) => item.id)).toEqual(['a1', 'a2']);
    expect(findPublicArticlesPage).toHaveBeenCalledWith({
      brand: 'brand-articles',
      limit: 100,
      page: 2,
      sortBy: 'publishedAt',
      sortOrder: 'desc',
    });
  });

  it('is empty, not an error, when the articles cannot be loaded', async () => {
    findPublicArticlesPage.mockRejectedValue(new Error('down'));

    await expect(getCreatorArticles('brand-articles-down')).resolves.toEqual(
      [],
    );
  });
});
