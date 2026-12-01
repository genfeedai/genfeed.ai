import type { Article } from '@genfeedai/models/content/article.model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const findAllPublicArticles = vi.hoisted(() => vi.fn());
const findPublicProfileBySlug = vi.hoisted(() => vi.fn());

vi.mock('@services/external/public.service', () => ({
  PublicService: {
    getInstance: () => ({ findAllPublicArticles, findPublicProfileBySlug }),
  },
}));

import { getGenfeedArticlesCached } from './blog-loader';

function article(slug: string, handle: string | undefined): Article {
  return { brand: handle ? { slug: handle } : undefined, slug } as Article;
}

describe('getGenfeedArticlesCached', () => {
  beforeEach(() => {
    findAllPublicArticles.mockReset();
    findPublicProfileBySlug.mockReset();
    findPublicProfileBySlug.mockResolvedValue({ id: 'brand-genfeed' });
  });

  it("keeps Genfeed's own articles, in the order the API returned them", async () => {
    findAllPublicArticles.mockResolvedValue([
      article('newest', 'genfeedai'),
      article('community-post', 'someone-else'),
      article('older', 'genfeedai'),
      article('no-brand', undefined),
    ]);

    const result = await getGenfeedArticlesCached();

    expect(result.map((item) => item.slug)).toEqual(['newest', 'older']);
    expect(findPublicProfileBySlug).toHaveBeenCalledWith('genfeedai');
    expect(findAllPublicArticles).toHaveBeenCalledWith({
      brandId: 'brand-genfeed',
      sortBy: 'publishedAt',
      sortOrder: 'desc',
    });
  });

  it('reads as empty, without listing every creator, when the Genfeed brand is missing', async () => {
    findPublicProfileBySlug.mockResolvedValue(null);

    await expect(getGenfeedArticlesCached()).resolves.toEqual([]);
    expect(findAllPublicArticles).not.toHaveBeenCalled();
  });

  it('reads as empty when the API fails, so the blog still renders', async () => {
    findAllPublicArticles.mockRejectedValue(new Error('API down'));

    await expect(getGenfeedArticlesCached()).resolves.toEqual([]);
  });
});
