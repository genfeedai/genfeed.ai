import { Timeframe } from '@genfeedai/contracts';
import type {
  IDiscoveryTrendFilters,
  ITrendVideo,
} from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isBrandResourceReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { TrendsService } from '@services/social/trends.service';
import { useQuery } from '@tanstack/react-query';
import { PLATFORM_CONFIGS } from '@ui-constants/platform.constant';
import { useState } from 'react';
import { useResearchSearchParamState } from '@/features/research/work-surface/ResearchWorkSurfaceProvider';

const LEADING_HASH_PATTERN = /^#/;

const TRENDS_PLATFORMS = [
  PLATFORM_CONFIGS.tiktok,
  PLATFORM_CONFIGS.youtube,
  PLATFORM_CONFIGS.instagram,
  PLATFORM_CONFIGS.twitter,
  PLATFORM_CONFIGS.linkedin,
  PLATFORM_CONFIGS.reddit,
  PLATFORM_CONFIGS.pinterest,
];
export type ViralVideoTimeframe = Timeframe.H24 | Timeframe.H72 | Timeframe.D7;

/** `initialPlatform` is the platform shown first; one the page cannot filter by shows all. */
export function useDiscoveryTrends(initialPlatform = '') {
  const scope = useCollectionScope();
  const enabled = isBrandResourceReady(scope);
  const getService = useAuthedService((token: string) =>
    TrendsService.getInstance(token),
  );
  const scopeKey = JSON.stringify([scope.organizationId, scope.brandId]);
  const [relevance, setRelevanceParam] = useResearchSearchParamState<
    'brand' | 'market'
  >({
    allowedValues: ['brand', 'market'],
    defaultValue: 'brand',
    key: 'relevance',
  });
  const initialFilters: Omit<IDiscoveryTrendFilters, 'relevance'> = {
    scopeKey,
    timeframe: Timeframe.H72,
    platform: TRENDS_PLATFORMS.some(({ id }) => id === initialPlatform)
      ? initialPlatform
      : '',
    hashtag: '',
  };
  const [filters, setFilters] = useState(initialFilters);
  const activeFilters =
    filters.scopeKey === scopeKey ? filters : initialFilters;
  const {
    timeframe: videoTimeframe,
    platform: hashtagPlatform,
    hashtag: selectedHashtag,
  } = activeFilters;
  const [remixVideo, setRemixVideo] = useState<ITrendVideo | null>(null);
  if (filters.scopeKey !== scopeKey) {
    setFilters(initialFilters);
    setRemixVideo(null);
  }
  function setRelevance(value: 'market' | 'brand') {
    setRelevanceParam(value);
    setFilters({ ...activeFilters, hashtag: '' });
    setRemixVideo(null);
  }
  function setVideoTimeframe(value: ViralVideoTimeframe) {
    setFilters({ ...activeFilters, timeframe: value, hashtag: '' });
    setRemixVideo(null);
  }
  function setHashtagPlatform(value: string) {
    setFilters({ ...activeFilters, platform: value, hashtag: '' });
    setRemixVideo(null);
  }
  function setSelectedHashtag(value: string) {
    setFilters({ ...activeFilters, hashtag: value });
  }
  const identity = [scope.organizationId, scope.brandId];
  const topics = useQuery({
    queryKey: [
      'discovery-topics',
      ...identity,
      relevance,
      hashtagPlatform,
      videoTimeframe,
    ],
    enabled,
    queryFn: async ({ signal }) =>
      (await getService()).getTrendsDiscovery({
        brandId: scope.brandId,
        relevance,
        platform: hashtagPlatform || undefined,
        timeframe: videoTimeframe,
        signal,
      }),
    staleTime: 30000,
    retry: false,
  });
  const videos = useQuery({
    queryKey: [
      'discovery-videos',
      ...identity,
      relevance,
      hashtagPlatform,
      videoTimeframe,
    ],
    enabled,
    queryFn: async ({ signal }) =>
      (await getService()).getViralVideos({
        brandId: scope.brandId,
        signal,
        platform: hashtagPlatform || undefined,
        relevance,
        limit: 100,
        timeframe: videoTimeframe,
      }),
    staleTime: 30000,
    retry: false,
  });
  const health = useQuery({
    queryKey: ['discovery-health', ...identity],
    enabled,
    queryFn: async ({ signal }) =>
      (await getService()).getCorpusFreshnessHealth(signal),
    staleTime: 30000,
    retry: false,
  });
  const hashtags = useQuery({
    queryKey: [
      'discovery-hashtags',
      ...identity,
      relevance,
      hashtagPlatform,
      videoTimeframe,
    ],
    enabled,
    queryFn: async ({ signal }) =>
      (await getService()).getTrendingHashtags({
        brandId: scope.brandId,
        signal,
        relevance,
        timeframe: videoTimeframe,
        platform: hashtagPlatform || undefined,
        limit: 24,
      }),
    staleTime: 30000,
    retry: false,
  });
  const sounds = useQuery({
    queryKey: [
      'discovery-sounds',
      ...identity,
      relevance,
      hashtagPlatform,
      videoTimeframe,
    ],
    enabled,
    queryFn: async ({ signal }) =>
      (await getService()).getTrendingSounds({
        brandId: scope.brandId,
        limit: 12,
        relevance,
        platform: hashtagPlatform || undefined,
        timeframe: videoTimeframe,
        signal,
      }),
    staleTime: 30000,
    retry: false,
  });
  const preferences = useQuery({
    queryKey: ['discovery-brand-preferences', ...identity],
    enabled: enabled && relevance === 'brand',
    queryFn: async () => {
      const service = await getService();
      return (await service.getPreferences?.()) ?? null;
    },
    staleTime: 60000,
    retry: false,
  });
  const isBrandEmpty =
    relevance === 'brand' &&
    !topics.isLoading &&
    !videos.isLoading &&
    !hashtags.isLoading &&
    !sounds.isLoading &&
    !topics.error &&
    !videos.error &&
    !hashtags.error &&
    !sounds.error &&
    (topics.data?.trends?.length ?? 0) === 0 &&
    (videos.data?.length ?? 0) === 0 &&
    (hashtags.data?.length ?? 0) === 0 &&
    (sounds.data?.length ?? 0) === 0;
  const fallbackTopics = useQuery({
    queryKey: [
      'discovery-topics',
      ...identity,
      'market',
      hashtagPlatform,
      videoTimeframe,
    ],
    enabled: enabled && isBrandEmpty,
    queryFn: async ({ signal }) =>
      (await getService()).getTrendsDiscovery({
        brandId: scope.brandId,
        relevance: 'market',
        platform: hashtagPlatform || undefined,
        timeframe: videoTimeframe,
        signal,
      }),
    staleTime: 30000,
    retry: false,
  });
  const fallbackVideos = useQuery({
    queryKey: [
      'discovery-videos',
      ...identity,
      'market',
      hashtagPlatform,
      videoTimeframe,
    ],
    enabled: enabled && isBrandEmpty,
    queryFn: async ({ signal }) =>
      (await getService()).getViralVideos({
        brandId: scope.brandId,
        signal,
        platform: hashtagPlatform || undefined,
        relevance: 'market',
        limit: 100,
        timeframe: videoTimeframe,
      }),
    staleTime: 30000,
    retry: false,
  });
  const fallbackHashtags = useQuery({
    queryKey: [
      'discovery-hashtags',
      ...identity,
      'market',
      hashtagPlatform,
      videoTimeframe,
    ],
    enabled: enabled && isBrandEmpty,
    queryFn: async ({ signal }) =>
      (await getService()).getTrendingHashtags({
        brandId: scope.brandId,
        signal,
        relevance: 'market',
        timeframe: videoTimeframe,
        platform: hashtagPlatform || undefined,
        limit: 24,
      }),
    staleTime: 30000,
    retry: false,
  });
  const fallbackSounds = useQuery({
    queryKey: [
      'discovery-sounds',
      ...identity,
      'market',
      hashtagPlatform,
      videoTimeframe,
    ],
    enabled: enabled && isBrandEmpty,
    queryFn: async ({ signal }) =>
      (await getService()).getTrendingSounds({
        brandId: scope.brandId,
        limit: 12,
        relevance: 'market',
        platform: hashtagPlatform || undefined,
        timeframe: videoTimeframe,
        signal,
      }),
    staleTime: 30000,
    retry: false,
  });
  const hasSharedFallbackItems =
    (fallbackTopics.data?.trends?.length ?? 0) > 0 ||
    (fallbackVideos.data?.length ?? 0) > 0 ||
    (fallbackHashtags.data?.length ?? 0) > 0 ||
    (fallbackSounds.data?.length ?? 0) > 0;
  const isShowingSharedFallback = isBrandEmpty && hasSharedFallbackItems;
  const hasNicheKeywords = Boolean(
    preferences.data &&
      [
        ...(preferences.data.keywords ?? []),
        ...(preferences.data.hashtags ?? []),
        ...(preferences.data.categories ?? []),
      ].some((term) => typeof term === 'string' && term.trim().length > 0),
  );
  const isPreferencesResolved = preferences.isFetched && !preferences.isError;
  const activeTopics = isBrandEmpty ? fallbackTopics : topics;
  const activeVideos = isBrandEmpty ? fallbackVideos : videos;
  const activeHashtags = isBrandEmpty ? fallbackHashtags : hashtags;
  const activeSounds = isBrandEmpty ? fallbackSounds : sounds;
  const allVideos = activeVideos.data ?? [];
  const viralVideos = selectedHashtag
    ? allVideos.filter((video) =>
        (video.hashtags ?? []).some(
          (tag) =>
            tag.replace(LEADING_HASH_PATTERN, '').toLowerCase() ===
            selectedHashtag.toLowerCase(),
        ),
      )
    : allVideos;
  return {
    PLATFORM_CONFIG_LOOKUP: PLATFORM_CONFIGS,
    TRENDS_PLATFORMS,
    relevance,
    setRelevance,
    isShowingSharedFallback,
    hasNicheKeywords,
    isPreferencesResolved,
    selectedHashtag,
    setSelectedHashtag,
    corpusHealth: health.data ?? null,
    isCorpusHealthUnavailable: Boolean(health.error),
    trendingTopics: activeTopics.data?.trends ?? [],
    isLoadingTrends:
      topics.isLoading || (isBrandEmpty && fallbackTopics.isLoading),
    viralVideos,
    isLoadingVideos:
      videos.isLoading || (isBrandEmpty && fallbackVideos.isLoading),
    trendingHashtags: activeHashtags.data ?? [],
    isLoadingHashtags:
      hashtags.isLoading || (isBrandEmpty && fallbackHashtags.isLoading),
    trendingSounds: activeSounds.data ?? [],
    isLoadingSounds:
      sounds.isLoading || (isBrandEmpty && fallbackSounds.isLoading),
    error:
      topics.error ||
      videos.error ||
      hashtags.error ||
      sounds.error ||
      (isBrandEmpty
        ? fallbackTopics.error ||
          fallbackVideos.error ||
          fallbackHashtags.error ||
          fallbackSounds.error
        : null),
    videoTimeframe,
    setVideoTimeframe,
    hashtagPlatform,
    setHashtagPlatform,
    remixVideo: filters.scopeKey === scopeKey ? remixVideo : null,
    handleRemixClose: () => setRemixVideo(null),
    handleVideoClick: setRemixVideo,
    reload: () =>
      Promise.all([
        topics.refetch(),
        videos.refetch(),
        health.refetch(),
        hashtags.refetch(),
        sounds.refetch(),
        ...(relevance === 'brand' ? [preferences.refetch()] : []),
        ...(isBrandEmpty
          ? [
              fallbackTopics.refetch(),
              fallbackVideos.refetch(),
              fallbackHashtags.refetch(),
              fallbackSounds.refetch(),
            ]
          : []),
      ]),
  };
}
