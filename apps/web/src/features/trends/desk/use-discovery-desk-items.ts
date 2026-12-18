'use client';

import { SocialSourceType } from '@genfeedai/contracts';
import type {
  AdsResearchResponse,
  ISocialSource,
  ITrendVideo,
  SocialSourcesResponse,
} from '@genfeedai/contracts/interfaces';
import { AdsResearchService } from '@genfeedai/services/ads/ads-research.service';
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
  toDeskItemFromAd,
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

const EMPTY_ADS: AdsResearchResponse = {
  connectedAds: [],
  filters: {},
  publicAds: [],
  summary: {
    connectedCount: 0,
    publicCount: 0,
    reviewPolicy: '',
    selectedPlatform: 'all',
    selectedSource: 'public',
  },
};

const FOLLOWING_POSTS_LIMIT = 100;
const PAID_ADS_LIMIT = 50;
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
  const getAdsResearchService = useAuthedService((token: string) =>
    AdsResearchService.getInstance(token),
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

  const savedAdsQueryKey = useMemo(
    () => ['ads-research', 'desk-public', brandId],
    [brandId],
  );
  const {
    data: savedAdsResponse = EMPTY_ADS,
    error: savedAdsError,
    isLoading: isLoadingSavedAds,
    isFetching: isFetchingSavedAds,
    refetch: refetchSavedAds,
  } = useScopedQuery<AdsResearchResponse>({
    enabled: collectionScope.pageScope !== 'org',
    isReady: isBrandReady,
    queryFn: async () => {
      const service = await getAdsResearchService();
      // Cached GET against already-saved competitor ads only; never starts a scan.
      return service.list({
        brandId,
        limit: PAID_ADS_LIMIT,
        source: 'public',
      });
    },
    queryKey: savedAdsQueryKey,
    refetchOnWindowFocus: false,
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
      ...savedAdsResponse.publicAds.map(toDeskItemFromAd),
    ]);
  }, [
    trendContent.items,
    followingFeed.posts,
    followingFeed.sources,
    savedAdsResponse.publicAds,
    viralVideos,
  ]);

  const refresh = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['trend-content'] }),
      queryClient.invalidateQueries({ queryKey: ['social-sources-feed'] }),
      queryClient.invalidateQueries({ queryKey: viralVideosQueryKey }),
      queryClient.invalidateQueries({ queryKey: savedAdsQueryKey }),
    ]);
    await Promise.all([
      refetchTrendContent(),
      refetchFollowingFeed(),
      refetchViralVideos(),
      refetchSavedAds(),
    ]);
  }, [
    queryClient,
    refetchFollowingFeed,
    refetchSavedAds,
    refetchTrendContent,
    refetchViralVideos,
    savedAdsQueryKey,
    viralVideosQueryKey,
  ]);

  const isLoading =
    isLoadingTrendContent ||
    isLoadingFollowingFeed ||
    isLoadingViralVideos ||
    isLoadingSavedAds;
  const isFetching =
    isFetchingTrendContent ||
    isFetchingFollowingFeed ||
    isFetchingViralVideos ||
    isFetchingSavedAds;

  return {
    error:
      trendContentError ??
      followingFeedError ??
      viralVideosError ??
      savedAdsError ??
      null,
    isLoading,
    isRefreshing: isFetching && !isLoading,
    items,
    refresh,
    sources: followingFeed.sources,
    summary: trendContent.summary,
  };
}
