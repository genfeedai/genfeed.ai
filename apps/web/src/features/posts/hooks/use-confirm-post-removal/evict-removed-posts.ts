import { updateCachedQueries } from '@hooks/auth/update-cached-queries/update-cached-queries';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { PUBLISHING_LIBRARY_QUERY_KEY } from '@/features/posts/library/publishing-content-library.helpers';
import type { PublishingContentCollections } from '@/features/posts/library/use-publishing-in-flight-overlay';

/** The other cached reads that list posts or releases, matched by their first key. */
const POST_LIST_QUERY_KEYS = new Set([
  'content-calendar',
  'post-detail-release',
  'posts-list',
  'publish-captured-list',
  'publish-release-list',
  'review-inbox',
]);

function isPostListQuery(queryKey: QueryKey): boolean {
  const [first] = queryKey;
  return (
    typeof first === 'string' &&
    (POST_LIST_QUERY_KEYS.has(first) || first.startsWith('publish-overview-'))
  );
}

/**
 * The library without the removed posts. A release leaves with its last
 * target: the server lists no release whose posts are all deleted.
 */
export function withoutRemovedPosts(
  collections: PublishingContentCollections,
  removedIds: ReadonlySet<string>,
): PublishingContentCollections {
  return {
    ...collections,
    posts: collections.posts.filter((post) => !removedIds.has(post.id)),
    releases: collections.releases?.flatMap((release) => {
      if (!release.targets) {
        return [release];
      }
      const targets = release.targets.filter(
        (target) => !removedIds.has(target.id),
      );
      if (targets.length === release.targets.length) {
        return [release];
      }
      return targets.length > 0 ? [{ ...release, targets }] : [];
    }),
  };
}

/**
 * Takes deleted posts out of every list on screen, wherever the delete ran:
 * the Posts library drops them in place, and the other post and release lists
 * read again (or on their next visit).
 */
export async function evictRemovedPosts(
  queryClient: QueryClient,
  removedIds: string[],
): Promise<void> {
  if (removedIds.length === 0) {
    return;
  }
  const removed = new Set(removedIds);
  const libraryFilters = { queryKey: [PUBLISHING_LIBRARY_QUERY_KEY] };

  await updateCachedQueries<PublishingContentCollections>(
    queryClient,
    libraryFilters,
    (current) => withoutRemovedPosts(current, removed),
  );
  // Read the library again on its next visit, not now: the rows on screen
  // are already right, and the full read is four collections.
  await Promise.all([
    queryClient.invalidateQueries({ ...libraryFilters, refetchType: 'none' }),
    queryClient.invalidateQueries({
      predicate: (query) => isPostListQuery(query.queryKey),
    }),
  ]);
}
