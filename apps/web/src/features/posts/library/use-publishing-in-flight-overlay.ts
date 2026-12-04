import type { IPost, IReleaseGroup } from '@genfeedai/contracts/interfaces';
import type { Article } from '@models/content/article.model';
import type { Newsletter } from '@models/content/newsletter.model';
import type { PostsService } from '@services/content/posts.service';
import type { ReleaseGroupsService } from '@services/content/release-groups.service';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import {
  getInFlightPublishingIds,
  IN_FLIGHT_REFETCH_MS,
} from '@/features/posts/library/publishing-content-library.helpers';

export interface PublishingContentCollections {
  articles: Article[];
  newsletters: Newsletter[];
  posts: IPost[];
  releases?: IReleaseGroup[];
}

interface UsePublishingInFlightOverlayOptions {
  brandId: string | null | undefined;
  enabled: boolean;
  getPostsService: () => Promise<PostsService>;
  getReleasesService: () => Promise<ReleaseGroupsService>;
  loadedCollections: PublishingContentCollections;
  loadedDataUpdatedAt: number;
  organizationId: string | null | undefined;
}

/**
 * Polls only in-flight posts and releases instead of refetching all four full
 * content library collections on an interval.
 */
export function usePublishingInFlightOverlay({
  brandId,
  enabled,
  getPostsService,
  getReleasesService,
  loadedCollections,
  loadedDataUpdatedAt,
  organizationId,
}: UsePublishingInFlightOverlayOptions): PublishingContentCollections {
  const baseInFlightIds = useMemo(
    () =>
      getInFlightPublishingIds({
        posts: loadedCollections.posts ?? [],
        releases: loadedCollections.releases ?? [],
      }),
    [loadedCollections.posts, loadedCollections.releases],
  );
  const inFlightKey = useMemo(
    () =>
      `${baseInFlightIds.releaseIds.join(',')}|${baseInFlightIds.postIds.join(',')}`,
    [baseInFlightIds.postIds, baseInFlightIds.releaseIds],
  );
  const initialInFlightSnapshot = useMemo(() => {
    const posts = new Map<string, IPost>();
    for (const post of loadedCollections.posts ?? []) {
      if (baseInFlightIds.postIds.includes(post.id)) {
        posts.set(post.id, post);
      }
    }
    const releases = new Map<string, IReleaseGroup>();
    for (const release of loadedCollections.releases ?? []) {
      if (baseInFlightIds.releaseIds.includes(release.id)) {
        releases.set(release.id, release);
      }
    }
    return { posts, releases };
  }, [
    baseInFlightIds.postIds,
    baseInFlightIds.releaseIds,
    loadedCollections.posts,
    loadedCollections.releases,
  ]);

  const { data: polledInFlight, dataUpdatedAt: polledDataUpdatedAt } =
    useQuery<{
      posts: Map<string, IPost>;
      releases: Map<string, IReleaseGroup>;
    }>({
      enabled: enabled && inFlightKey !== '|',
      initialData: initialInFlightSnapshot,
      initialDataUpdatedAt: loadedDataUpdatedAt,
      queryFn: async ({ signal }) => {
        const { postIds, releaseIds } = baseInFlightIds;
        const [postsService, releasesService] = await Promise.all([
          postIds.length > 0 ? getPostsService() : null,
          releaseIds.length > 0 ? getReleasesService() : null,
        ]);
        const [refreshedPosts, refreshedReleases] = await Promise.all([
          postsService
            ? Promise.allSettled(
                postIds.map((id) =>
                  postsService.findOne(id, undefined, signal),
                ),
              )
            : Promise.resolve([]),
          releasesService
            ? Promise.allSettled(
                releaseIds.map((id) => releasesService.getOne(id, signal)),
              )
            : Promise.resolve([]),
        ]);
        const posts = new Map<string, IPost>();
        for (const result of refreshedPosts) {
          if (result.status === 'fulfilled' && result.value) {
            posts.set(result.value.id, result.value);
          }
        }
        const releases = new Map<string, IReleaseGroup>();
        for (const result of refreshedReleases) {
          if (result.status === 'fulfilled' && result.value) {
            releases.set(result.value.id, result.value);
          }
        }
        return { posts, releases };
      },
      queryKey: [
        'publishing-posts-library-in-flight',
        organizationId,
        brandId,
        loadedDataUpdatedAt,
        inFlightKey,
      ],
      refetchInterval: (query) => {
        const latest = query.state.data;
        if (!latest) {
          return IN_FLIGHT_REFETCH_MS;
        }
        const remaining = getInFlightPublishingIds({
          posts: (loadedCollections.posts ?? []).map(
            (post) => latest.posts.get(post.id) ?? post,
          ),
          releases: (loadedCollections.releases ?? []).map(
            (release) => latest.releases.get(release.id) ?? release,
          ),
        });
        return remaining.postIds.length > 0 || remaining.releaseIds.length > 0
          ? IN_FLIGHT_REFETCH_MS
          : false;
      },
      refetchIntervalInBackground: false,
      refetchOnMount: false,
      refetchOnWindowFocus: false,
      staleTime: IN_FLIGHT_REFETCH_MS,
    });

  return useMemo<PublishingContentCollections>(() => {
    if (
      !polledInFlight ||
      !(polledDataUpdatedAt > loadedDataUpdatedAt) ||
      !(polledInFlight.posts instanceof Map) ||
      !(polledInFlight.releases instanceof Map)
    ) {
      return loadedCollections;
    }
    return {
      articles: loadedCollections.articles,
      newsletters: loadedCollections.newsletters,
      posts: (loadedCollections.posts ?? []).map(
        (post) => polledInFlight.posts.get(post.id) ?? post,
      ),
      releases: (loadedCollections.releases ?? []).map(
        (release) => polledInFlight.releases.get(release.id) ?? release,
      ),
    };
  }, [
    loadedCollections,
    loadedDataUpdatedAt,
    polledDataUpdatedAt,
    polledInFlight,
  ]);
}
