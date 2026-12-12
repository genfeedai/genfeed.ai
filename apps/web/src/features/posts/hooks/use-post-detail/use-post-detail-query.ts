'use client';

import type { IPost } from '@genfeedai/contracts/interfaces';
import { PostsService } from '@genfeedai/services/content/posts.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import type { ScopedQueryResult } from '@hooks/data/use-scoped-query/use-scoped-query';
import { isServiceOperationError } from '@services/core/operation-error';
import { useRef } from 'react';

const POST_STATUS_POLL_INTERVAL_MS = 15_000;

export interface UsePostDetailQueryOptions {
  postId: string;
  /** Re-reads on an interval while this returns true for the cached post. */
  shouldPoll?: (post: IPost | null | undefined) => boolean;
}

/**
 * The one read of a post record, under the `['post-detail', id]` key.
 *
 * The content desk reads the post through it to decide which editor to mount,
 * and `PostDetail` reads it again through the same key: the second read is a
 * cache hit, so opening a post costs one request, not two in a row.
 */
export function usePostDetailQuery({
  postId,
  shouldPoll,
}: UsePostDetailQueryOptions): ScopedQueryResult<IPost | null> {
  const postRef = useRef<IPost | null>(null);
  const query = useAuthedQuery<PostsService, IPost | null>({
    queryFn: async (service) => {
      const url = `GET /posts/${postId}`;
      try {
        const data = await service.findOne(postId);
        if (!data?.id) return null;
        logger.info(`${url} successful`, data);
        const previous = postRef.current;
        // Keep the credential through a refresh that answers without it, so
        // the account header never flashes empty.
        return previous?.id === data.id
          ? { ...data, credential: data.credential ?? previous.credential }
          : data;
      } catch (err: unknown) {
        // A post the API cannot find (deleted, outside the viewer's scope, or
        // an article or newsletter id) is an expected state, not an error.
        if (isServiceOperationError(err) && err.status === 404) {
          logger.info(`${url} not found`);
          return null;
        }
        logger.error('Failed to fetch post', err);
        throw err;
      }
    },
    queryKey: ['post-detail', postId],
    refetchInterval: ({ state }) =>
      shouldPoll?.(state.data) ? POST_STATUS_POLL_INTERVAL_MS : false,
    service: (token: string) => PostsService.getInstance(token),
  });
  postRef.current = query.data ?? null;
  return query;
}
