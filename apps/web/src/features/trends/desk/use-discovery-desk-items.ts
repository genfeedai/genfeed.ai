'use client';

import { SocialSourceType } from '@genfeedai/contracts';
import type {
  ISocialSource,
  ITrendVideo,
  SocialSourcesResponse,
} from '@genfeedai/contracts/interfaces';
import { SocialSourcesService } from '@genfeedai/services/social/social-sources.service';
import { TrendsService } from '@genfeedai/services/social/trends.service';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useScopedQuery } from '@hooks/data/use-scoped-query/use-scoped-query';
import {
  isBrandResourceReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import type {
  TrendContentResponse,
  TrendsSummary,
} from '@props/trends/trends-page.props';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import type { DiscoveryDeskItem } from '@/features/trends/props/discovery-desk.props';
import {
  deduplicateDeskItems,
  isObservedTrendContent,
  toDeskItemFromSourcePost,
  toDeskItemFromTrend,
  toDeskItemFromViralVideo,
} from './desk-items';

const EMPTY_SUMMARY: TrendsSummary = {
  connectedPlatforms: [],
  lockedPlatforms: [],
  totalItems: 0,
  totalTrends: 0,
};

const EMPTY_TREND_CONTENT: TrendContentResponse = {
  items: [],
  summary: EMPTY_SUMMARY,
};

const EMPTY_FEED: SocialSourcesResponse = {
  posts: [],
  sources: [],
  summary: {
    activeSources: 0,
    totalPosts: 0,
    totalSources: 0,
  },
};

const FOLLOWING_POSTS_LIMIT = 100;
const VIRAL_VIDEOS_LIMIT = 12;

export interface UseDiscoveryDeskItemsReturn {
  items: DiscoveryDeskItem[];
  summary: TrendsSummary;
  sources: ISocialSource[];
  isLoading: boolean;
  isRefreshing: boolean;
  error: Error | null;
  refresh: () => Promise<void>;
}

export function useDiscoveryDeskItems(): UseDiscoveryDeskItemsReturn {
  const collectionScope = useCollectionScope();
  const { brandId } = collectionScope;
  const isBrandReady = isBrandResourceReady(collectionScope);
  const queryClient = useQueryClient();

  const getTrendsService = useAuthedService((token: string) =>
    TrendsService.getInstance(token),
  );
  const getSocialSourcesService = useAuthedService((token: string) =>
    SocialSourcesService.getInstance(token),
  );

  const trendContentQueryKey = ['trend-content', brandId, undefined];
  const {
    data: trendContent = EMPTY_TREND_CONTENT,
    error: trendContentError,
    isLoading: isLoadingTrendContent,
    isFetching: isFetchingTrendContent,
    refetch: refetchTrendContent,
  } = useScopedQuery<TrendContentResponse>({
    enabled: collectionScope.pageScope !== 'org',
    isReady: isBrandReady,
    queryFn: async () => {
      const service = await getTrendsService();
      return service.getTrendContent({ brandId });
    },
    queryKey: trendContentQueryKey,
  });

  const followingFeedQueryKey = ['social-sources-feed', brandId, undefined, ''];
  const {
    data: followingFeed = EMPTY_FEED,
    error: followingFeedError,
    isLoading: isLoadingFollowingFeed,
    isFetching: isFetchingFollowingFeed,
    refetch: refetchFollowingFeed,
  } = useScopedQuery<SocialSourcesResponse>({
    enabled: collectionScope.pageScope !== 'org',
    isReady: isBrandReady,
    queryFn: async () => {
      const service = await getSocialSourcesService();
      return service.getFollowingFeed({
        brandId,
        postsLimit: FOLLOWING_POSTS_LIMIT,
      });
    },
    queryKey: followingFeedQueryKey,
  });

  const viralVideosQueryKey = useMemo(
    () => ['trends-list-viral-videos', brandId],
    [brandId],
  );
  const {
    data: viralVideos = [],
    error: viralVideosError,
    isLoading: isLoadingViralVideos,
    isFetching: isFetchingViralVideos,
    refetch: refetchViralVideos,
  } = useScopedQuery<ITrendVideo[]>({
    enabled: collectionScope.pageScope !== 'org',
    isReady: isBrandReady,
    queryFn: async () => {
      const service = await getTrendsService();
      return service.getViralVideos({
        brandId,
        relevance: 'brand',
        limit: VIRAL_VIDEOS_LIMIT,
      });
    },
    queryKey: viralVideosQueryKey,
  });

  const items = useMemo<DiscoveryDeskItem[]>(() => {
    const importedSourceIds = new Set(
      followingFeed.sources
        .filter((source) => source.sourceType === SocialSourceType.POST)
        .map((source) => source.id),
    );
    return deduplicateDeskItems([
      ...trendContent.items
        .filter(isObservedTrendContent)
        .map(toDeskItemFromTrend),
      ...followingFeed.posts.map((post) =>
        toDeskItemFromSourcePost(post, {
          isImportedPost: importedSourceIds.has(post.sourceId),
        }),
      ),
      ...viralVideos.map(toDeskItemFromViralVideo),
    ]);
  }, [
    trendContent.items,
    followingFeed.posts,
    followingFeed.sources,
    viralVideos,
  ]);

  const refresh = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['trend-content'] }),
      queryClient.invalidateQueries({ queryKey: ['social-sources-feed'] }),
      queryClient.invalidateQueries({ queryKey: viralVideosQueryKey }),
    ]);
    await Promise.all([
      refetchTrendContent(),
      refetchFollowingFeed(),
      refetchViralVideos(),
    ]);
  }, [
    queryClient,
    refetchFollowingFeed,
    refetchTrendContent,
    refetchViralVideos,
    viralVideosQueryKey,
  ]);

  const isLoading =
    isLoadingTrendContent || isLoadingFollowingFeed || isLoadingViralVideos;
  const isFetching =
    isFetchingTrendContent || isFetchingFollowingFeed || isFetchingViralVideos;

  return {
    error: trendContentError ?? followingFeedError ?? viralVideosError ?? null,
    isLoading,
    isRefreshing: isFetching && !isLoading,
    items,
    refresh,
    sources: followingFeed.sources,
    summary: trendContent.summary,
  };
}
