import type { Article } from '@models/content/article.model';
import { PublicService } from '@services/external/public.service';
import { cache } from 'react';
import { CREATOR_GALLERY_PAGE_SIZE, readAllPages } from '../creator-loader';

/**
 * Every public article of the creator, newest first, for the articles page. A
 * page that fails to load ends the list there, so one slow page never takes
 * the gallery down.
 */
export const getCreatorArticles = cache(
  async (brandId: string): Promise<Article[]> =>
    await readAllPages((page) =>
      PublicService.getInstance().findPublicArticlesPage({
        brand: brandId,
        limit: CREATOR_GALLERY_PAGE_SIZE,
        page,
        sortBy: 'publishedAt',
        sortOrder: 'desc',
      }),
    ),
);
