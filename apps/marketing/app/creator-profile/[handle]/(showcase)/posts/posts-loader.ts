import type { Post } from '@models/content/post.model';
import { PublicService } from '@services/external/public.service';
import { cache } from 'react';
import { CREATOR_GALLERY_PAGE_SIZE, readAllPages } from '../creator-loader';

/**
 * Every public post of the creator, newest first, for the posts wall. A page
 * that fails to load ends the list there, so one slow page never takes the
 * wall down.
 */
export const getCreatorPosts = cache(
  async (brandId: string): Promise<Post[]> =>
    await readAllPages((page) =>
      PublicService.getInstance().findPublicPostsPage({
        brand: brandId,
        limit: CREATOR_GALLERY_PAGE_SIZE,
        page,
      }),
    ),
);
