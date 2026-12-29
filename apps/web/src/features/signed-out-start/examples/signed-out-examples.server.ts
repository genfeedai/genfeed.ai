import 'server-only';

import {
  creatorPostPath,
  GENFEED_BRAND_HANDLE,
} from '@genfeedai/contracts/constants';
import {
  getPostMedia,
  postTitle,
  toPlainPostText,
} from '@genfeedai/helpers/content/public-post.helper';
import type { Post } from '@models/content/post.model';
import { EnvironmentService } from '@services/core/environment.service';
import { logger } from '@services/core/logger.service';
import { PublicService } from '@services/external/public.service';
import { cacheLife } from 'next/cache';
import type {
  SignedOutExamplePost,
  SignedOutExamples,
} from '../props/signed-out-examples.props';

const POSTS_LIMIT = 100;

function toExamplePost(post: Post): SignedOutExamplePost {
  const lead = getPostMedia(post.ingredients)[0];
  const platforms = [
    post.platform,
    ...(post.crossPosts ?? []).map(({ platform }) => platform),
  ].flatMap((platform) => (platform ? [String(platform).toLowerCase()] : []));

  return {
    comments: post.totalComments ?? 0,
    href: `${EnvironmentService.apps.website}${creatorPostPath(GENFEED_BRAND_HANDLE, post.id)}`,
    id: post.id,
    likes: post.totalLikes ?? 0,
    media: lead && {
      height: lead.height,
      isVideo: lead.kind === 'video',
      url: lead.url,
      width: lead.width,
    },
    platforms: [...new Set(platforms)],
    publishedAt: post.publishedAt ?? post.publicationDate,
    title: postTitle(post.label, toPlainPostText(post.description)),
    // Some platforms answer 0 when they report no views.
    views: post.totalViews || null,
  };
}

/**
 * What Genfeed's own public profile shows: published posts and their totals,
 * read without an account. Media addresses are signed for a few minutes, so
 * the copy is short-lived: under five minutes Next also keeps it out of the
 * page it builds ahead of time. An outage reads as nothing to show.
 */
export async function readSignedOutExamples(): Promise<SignedOutExamples> {
  'use cache';
  cacheLife({ expire: 240, revalidate: 60, stale: 60 });

  try {
    const service = PublicService.getInstance();
    const brand = await service.findPublicProfileBySlug(GENFEED_BRAND_HANDLE);
    if (!brand) {
      return { analytics: null, posts: [] };
    }
    const [posts, analytics] = await Promise.all([
      service.findPublicPosts({ brand: brand.id, limit: POSTS_LIMIT }),
      service.findPublicAnalytics(brand.id).catch(() => null),
    ]);
    return { analytics, posts: posts.map(toExamplePost) };
  } catch (error) {
    logger.error('Failed to read the public examples', error);
    return { analytics: null, posts: [] };
  }
}
