import { beforeEach, describe, expect, it, vi } from 'vitest';

const findPublicArticlesPage = vi.fn();

vi.mock('@services/external/public.service', () => ({
  PublicService: { getInstance: () => ({ findPublicArticlesPage }) },
}));

import type { Article } from '@models/content/article.model';
import { articleItem, getCreatorArticles } from './articles-loader';

const article = {
  category: 'guide',
  coverImageUrl: 'https://cdn.genfeed.ai/cover.jpg',
  id: 'article-1',
  label: 'The Frontier Tax',
  publishedAt: '2026-11-12T10:00:00Z',
  readingTime: 8,
  slug: 'the-frontier-tax',
  summary: 'What the newest models cost.',
} as Article;

describe('articleItem', () => {
  it('gives the blog card the article with its own link', () => {
    expect(articleItem(article, 'shayla')).toEqual({
      category: 'guide',
      coverUrl: 'https://cdn.genfeed.ai/cover.jpg',
      href: '/@shayla/articles/the-frontier-tax',
      id: 'article-1',
      minutes: 8,
      publishedAt: '2026-11-12T10:00:00Z',
      summary: 'What the newest models cost.',
      title: 'The Frontier Tax',
    });
  });

  it('falls back to the id for the link, and to one minute and a plain label', () => {
    const item = articleItem(
      {
        id: 'article-2',
        label: 'Bare',
        publishedAt: undefined,
      } as unknown as Article,
      'shayla',
    );

    expect(item).toMatchObject({
      category: 'Article',
      href: '/@shayla/articles/article-2',
      minutes: 1,
      publishedAt: '',
    });
    expect(item).not.toHaveProperty('coverUrl');
    expect(item).not.toHaveProperty('summary');
  });
});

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
