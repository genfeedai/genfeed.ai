import type { IPost } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { PostsService } from '@services/content/posts.service';
import { useQuery } from '@tanstack/react-query';

export const REVIEW_POST_QUERY_KEY = 'review-draft-post';

/**
 * The post behind a draft: all its media, its thread and its current text. The
 * draft itself only carries one picture and the text as it was generated.
 */
export function useReviewDraftPost(postId: string | undefined): IPost | null {
  const getPostsService = useAuthedService((token: string) =>
    PostsService.getInstance(token),
  );
  const { data } = useQuery({
    enabled: Boolean(postId),
    queryFn: async ({ signal }) =>
      (await getPostsService()).findOne(postId ?? '', {}, signal),
    queryKey: [REVIEW_POST_QUERY_KEY, postId],
  });
  return data ?? null;
}
