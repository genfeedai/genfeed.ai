import { creatorArticlePath } from '@genfeedai/contracts/constants';
import type { Article } from '@models/content/article.model';
import type { CreatorContentItem } from '@props/content/creator.props';
import { PublicService } from '@services/external/public.service';
import { cache } from 'react';
import { CREATOR_GALLERY_PAGE_SIZE, readAllPages } from '../creator-loader';

/** An article as the blog's card shows it: plain data, links and all. */
export function articleItem(
  article: Article,
  handle: string,
): CreatorContentItem {
  return {
    category: article.category || 'Article',
    ...(article.coverImageUrl ? { coverUrl: article.coverImageUrl } : {}),
    href: creatorArticlePath(handle, article.slug || article.id),
    id: article.id,
    minutes: article.readingTime || 1,
    publishedAt: article.publishedAt ?? article.createdAt ?? '',
    ...(article.summary ? { summary: article.summary } : {}),
    title: article.label,
  };
}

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
