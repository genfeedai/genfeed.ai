import { postMediaRenditionPath } from '@data/post-media-rendition';
import {
  creatorArticlePath,
  creatorPostPath,
} from '@genfeedai/contracts/constants';
import {
  getPostMedia,
  postPlatformLabel,
  postReadingMinutes,
  postTitle,
  toPlainPostText,
} from '@genfeedai/helpers/content/public-post.helper';
import type { Article } from '@models/content/article.model';
import type { Post } from '@models/content/post.model';
import type { CreatorContentItem } from '@props/content/creator.props';
import { PublicService } from '@services/external/public.service';
import { cache } from 'react';

/** The API rejects a larger page. */
const PAGE_SIZE = 100;
const SUMMARY_LENGTH = 160;

function postItem(post: Post, handle: string): CreatorContentItem {
  const text = toPlainPostText(post.description);
  const title = postTitle(post.label, text);
  const platformLabel = postPlatformLabel(post.platform);
  const cover = getPostMedia(post.ingredients).find(
    (item) => item.kind === 'image',
  );

  return {
    category: platformLabel ? `Post · ${platformLabel}` : 'Post',
    ...(cover
      ? { coverUrl: postMediaRenditionPath(handle, post.id, cover.id, 640) }
      : {}),
    href: creatorPostPath(handle, post.id),
    id: post.id,
    kind: 'post',
    minutes: postReadingMinutes(text),
    publishedAt: post.publishedAt ?? post.createdAt ?? '',
    ...(text !== title ? { summary: text.slice(0, SUMMARY_LENGTH) } : {}),
    title,
  };
}

function articleItem(article: Article, handle: string): CreatorContentItem {
  return {
    category: article.category || 'Article',
    ...(article.coverImageUrl ? { coverUrl: article.coverImageUrl } : {}),
    href: creatorArticlePath(handle, article.slug || article.id),
    id: article.id,
    kind: 'article',
    minutes: article.readingTime || 1,
    publishedAt: article.publishedAt ?? article.createdAt ?? '',
    ...(article.summary ? { summary: article.summary } : {}),
    title: article.label,
  };
}

/**
 * The creator's public posts and articles in one list, newest first: the
 * latest page of each kind, merged. A kind that fails to load reads as none,
 * so one slow listing never takes the page down.
 */
export const getCreatorContentItems = cache(
  async (brandId: string, handle: string): Promise<CreatorContentItem[]> => {
    const service = PublicService.getInstance();
    const [posts, articles] = await Promise.allSettled([
      service.findPublicPostsPage({
        brand: brandId,
        limit: PAGE_SIZE,
        page: 1,
      }),
      service.findPublicArticlesPage({
        brand: brandId,
        limit: PAGE_SIZE,
        page: 1,
        sortBy: 'publishedAt',
        sortOrder: 'desc',
      }),
    ]);

    return [
      ...(posts.status === 'fulfilled'
        ? posts.value.items.map((post) => postItem(post as Post, handle))
        : []),
      ...(articles.status === 'fulfilled'
        ? articles.value.items.map((article) =>
            articleItem(article as Article, handle),
          )
        : []),
    ].sort((left, right) => right.publishedAt.localeCompare(left.publishedAt));
  },
);
