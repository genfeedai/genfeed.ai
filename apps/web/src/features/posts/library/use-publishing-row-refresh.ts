import { updateCachedQueries } from '@hooks/auth/update-cached-queries/update-cached-queries';
import type { PostsService } from '@services/content/posts.service';
import type { ReleaseGroupsService } from '@services/content/release-groups.service';
import { logger } from '@services/core/logger.service';
import { type QueryKey, useQueryClient } from '@tanstack/react-query';
import type { PublishingContentCollections } from './use-publishing-in-flight-overlay';

interface PublishingRowRefreshOptions {
  collections: PublishingContentCollections;
  getPostsService: () => Promise<PostsService>;
  getReleasesService: () => Promise<ReleaseGroupsService>;
  libraryKey: QueryKey;
  refetch: () => Promise<unknown>;
}

export function usePublishingRowRefresh({
  collections,
  getPostsService,
  getReleasesService,
  libraryKey,
  refetch,
}: PublishingRowRefreshOptions) {
  const client = useQueryClient();
  // Read only the changed resource. A failed reconciliation falls back to the
  // complete query, including when a partial operation removed a release.
  return async function reconcileItem(
    id: string,
    isRelease: boolean,
    removedIds: string[] = [],
  ) {
    try {
      const removed = new Set(removedIds);
      const release = isRelease
        ? collections.releases?.find((row) => row.id === id)
        : undefined;
      const removeRelease =
        removed.size > 0 &&
        release?.targets?.every((target) => removed.has(target.id));
      const updatedRelease =
        isRelease && !removeRelease
          ? await (await getReleasesService()).getOne(id)
          : null;
      const updatedPost =
        !isRelease && !removed.has(id)
          ? await (await getPostsService()).findOne(id)
          : null;
      await updateCachedQueries<PublishingContentCollections>(
        client,
        { queryKey: libraryKey, exact: true },
        (current) => ({
          ...current,
          posts: current.posts
            .filter((post) => !removed.has(post.id))
            .map((post) => (post.id === updatedPost?.id ? updatedPost : post)),
          releases: current.releases
            ?.filter((row) => !removeRelease || row.id !== id)
            .map((row) =>
              row.id === updatedRelease?.id ? updatedRelease : row,
            ),
        }),
      );
    } catch (error) {
      logger.error('Failed to reconcile publishing row', error);
      await refetch();
    }
  };
}
