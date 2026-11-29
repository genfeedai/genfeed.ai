import {
  axiosResponse,
  collectionDocument,
  installMockHttp,
  type MockHttpInstance,
  resourceDocument,
} from '@services/__mocks__/http.mock';
import { TrendsService } from '@services/social/trends.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('TrendsService HTTP methods', () => {
  let service: TrendsService;
  let http: MockHttpInstance;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new TrendsService('trends-token');
    http = installMockHttp(service);
  });

  describe('getVideoPlayback', () => {
    it('returns the saved copy when the server has one', async () => {
      http.post.mockResolvedValue(
        axiosResponse({
          playbackExpiresAt: '2026-12-03T00:00:00.000Z',
          playbackUrl: 'https://cdn.example/clip.mp4',
        }),
      );

      await expect(service.getVideoPlayback('v 1')).resolves.toEqual({
        playbackExpiresAt: '2026-12-03T00:00:00.000Z',
        playbackUrl: 'https://cdn.example/clip.mp4',
        status: 'ready',
      });
      expect(http.post.mock.calls[0]?.[0]).toBe('/videos/v%201/playback');
    });

    it('answers "upgrade" when the plan does not include it', async () => {
      http.post.mockRejectedValue({ response: { status: 403 } });
      await expect(service.getVideoPlayback('v1')).resolves.toEqual({
        status: 'upgrade',
      });
    });

    it('answers "unavailable" when the video cannot be saved', async () => {
      http.post.mockRejectedValue({
        errors: [{ status: '422', title: 'Unprocessable' }],
      });
      await expect(service.getVideoPlayback('v1')).resolves.toEqual({
        status: 'unavailable',
      });
    });

    it('lets a server failure through', async () => {
      const failure = { response: { status: 500 } };
      http.post.mockRejectedValue(failure);
      await expect(service.getVideoPlayback('v1')).rejects.toBe(failure);
    });
  });

  describe('getSourcePostPlayback', () => {
    it('asks for the copy of a followed creator post', async () => {
      http.post.mockResolvedValue(
        axiosResponse({
          playbackExpiresAt: '2026-12-03T00:00:00.000Z',
          playbackUrl: 'https://cdn.example/post.mp4',
        }),
      );

      await expect(service.getSourcePostPlayback('p 1')).resolves.toEqual({
        playbackExpiresAt: '2026-12-03T00:00:00.000Z',
        playbackUrl: 'https://cdn.example/post.mp4',
        status: 'ready',
      });
      expect(http.post.mock.calls[0]?.[0]).toBe('/source-posts/p%201/playback');
    });
  });

  describe('getReferencePlayback', () => {
    it('asks for the copy of a source reference, not of a trend video', async () => {
      http.post.mockResolvedValue(
        axiosResponse({
          playbackExpiresAt: '2026-12-03T00:00:00.000Z',
          playbackUrl: 'https://cdn.example/ref.mp4',
        }),
      );

      await expect(service.getReferencePlayback('r 1')).resolves.toEqual({
        playbackExpiresAt: '2026-12-03T00:00:00.000Z',
        playbackUrl: 'https://cdn.example/ref.mp4',
        status: 'ready',
      });
      expect(http.post.mock.calls[0]?.[0]).toBe('/references/r%201/playback');
    });

    it('answers "upgrade" on a free plan', async () => {
      http.post.mockRejectedValue({ response: { status: 403 } });
      await expect(service.getReferencePlayback('r1')).resolves.toEqual({
        status: 'upgrade',
      });
    });
  });

  describe('preferences', () => {
    it('getPreferences unwraps the preferences envelope', async () => {
      const preferences = { platforms: ['tiktok'] };
      http.get.mockResolvedValue(axiosResponse({ preferences }));

      const result = await service.getPreferences();

      expect(http.get).toHaveBeenCalledWith('preferences');
      expect(result).toEqual(preferences);
    });

    it('getPreferences returns null when unset', async () => {
      http.get.mockResolvedValue(axiosResponse({}));
      await expect(service.getPreferences()).resolves.toBeNull();
    });

    it('savePreferences PUTs and falls back to the input on empty response', async () => {
      http.put.mockResolvedValue(axiosResponse({}));
      const preferences = { brandId: 'brand_1', platforms: ['tiktok'] };

      const result = await service.savePreferences(preferences);

      expect(http.put).toHaveBeenCalledWith('preferences', preferences);
      expect(result).toEqual(preferences);
    });

    it('savePreferences returns the server preferences when present', async () => {
      const serverPreferences = { platforms: ['youtube'] };
      http.put.mockResolvedValue(
        axiosResponse({ preferences: serverPreferences }),
      );

      const result = await service.savePreferences({ platforms: ['tiktok'] });

      expect(result).toEqual(serverPreferences);
    });
  });

  it('getTrendingTopics deserializes the collection', async () => {
    http.get.mockResolvedValue(
      axiosResponse(collectionDocument([{ id: 'trend_1', label: 'AI' }])),
    );

    const result = await service.getTrendingTopics();

    expect(http.get).toHaveBeenCalledWith('/');
    expect(result).toEqual([{ id: 'trend_1', label: 'AI' }]);
  });

  describe('viral listings', () => {
    it('getViralVideos passes only defined filters and unwraps videos', async () => {
      http.get.mockResolvedValue(
        axiosResponse({ videos: [{ id: 'video_1' }] }),
      );

      const result = await service.getViralVideos({
        limit: 5,
        platform: 'tiktok',
        timeframe: '7d',
      });

      expect(http.get).toHaveBeenCalledWith('/videos', {
        params: { limit: 5, platform: 'tiktok', timeframe: '7d' },
      });
      expect(result).toEqual([{ id: 'video_1' }]);
    });

    it('getViralVideos defaults to [] when the payload is empty', async () => {
      http.get.mockResolvedValue(axiosResponse({}));
      await expect(service.getViralVideos()).resolves.toEqual([]);
      expect(http.get).toHaveBeenCalledWith('/videos', { params: {} });
    });

    it('getViralLeaderboard unwraps the leaderboard', async () => {
      http.get.mockResolvedValue(
        axiosResponse({ leaderboard: [{ id: 'video_2' }] }),
      );

      const result = await service.getViralLeaderboard({
        limit: 10,
        timeframe: '24h',
      });

      expect(http.get).toHaveBeenCalledWith('/leaderboard', {
        params: { limit: 10, timeframe: '24h' },
      });
      expect(result).toEqual([{ id: 'video_2' }]);
    });

    it('getTrendingHashtags unwraps hashtags', async () => {
      http.get.mockResolvedValue(axiosResponse({ hashtags: [{ tag: '#ai' }] }));

      const result = await service.getTrendingHashtags({
        limit: 3,
        platform: 'instagram',
      });

      expect(http.get).toHaveBeenCalledWith('/hashtags', {
        params: { limit: 3, platform: 'instagram' },
      });
      expect(result).toEqual([{ tag: '#ai' }]);
    });

    it('getTrendingSounds unwraps sounds', async () => {
      http.get.mockResolvedValue(axiosResponse({ sounds: [{ id: 's1' }] }));

      const result = await service.getTrendingSounds({ limit: 2 });

      expect(http.get).toHaveBeenCalledWith('/sounds', {
        params: { limit: 2 },
      });
      expect(result).toEqual([{ id: 's1' }]);
    });
  });

  describe('discovery', () => {
    it('getTrendsDiscovery reads saved discovery data with platform filters', async () => {
      const payload = {
        summary: {
          connectedPlatforms: ['tiktok'],
          lockedPlatforms: [],
          totalTrends: 1,
        },
        trends: [{ id: 'trend_1' }],
      };
      http.get.mockResolvedValue(axiosResponse(payload));

      const result = await service.getTrendsDiscovery({
        platform: 'tiktok',
      });

      expect(http.get).toHaveBeenCalledWith('/discovery', {
        params: { platform: 'tiktok' },
      });
      expect(result).toEqual(payload);
    });

    it('getTrendsDiscovery falls back to an empty summary', async () => {
      http.get.mockResolvedValue(axiosResponse(undefined));

      const result = await service.getTrendsDiscovery();

      expect(result).toEqual({
        summary: {
          connectedPlatforms: [],
          lockedPlatforms: [],
          totalTrends: 0,
        },
        trends: [],
      });
    });

    it('getCorpusFreshnessHealth reads the scheduled corpus status', async () => {
      const health = {
        generatedAt: '2026-08-31T08:05:00.000Z',
        providerFailures: [],
        segments: [],
        status: 'empty' as const,
        summary: {
          activeTrends: 0,
          failingProviders: 0,
          freshSegments: 0,
          platforms: [],
          referenceRecords: 0,
          staleSegments: 0,
          totalSegments: 0,
        },
      };
      http.get.mockResolvedValue(axiosResponse(health));

      const controller = new AbortController();
      const result = await service.getCorpusFreshnessHealth(controller.signal);

      expect(http.get).toHaveBeenCalledWith('/corpus/health', {
        signal: controller.signal,
      });
      expect(result).toEqual(health);
    });

    it('getTrendById deserializes the trend and related-trends JSON:API documents', async () => {
      const analysis = {
        averageMentions: 100,
        averageViralityScore: 42,
        growthRate: 5,
        platform: 'tiktok',
        topic: 'AI',
        trendDirection: 'rising' as const,
      };
      http.get.mockResolvedValue(
        axiosResponse({
          analysis,
          relatedTrends: collectionDocument(
            [{ label: 'AI on X', topic: 'AI' }],
            { type: 'trend' },
          ),
          trend: resourceDocument(
            { label: 'AI', topic: 'AI' },
            { id: 'trend_1', type: 'trend' },
          ),
        }),
      );

      const result = await service.getTrendById('trend_1');

      expect(http.get).toHaveBeenCalledWith('/trend_1');
      expect(result).toEqual({
        analysis,
        relatedTrends: [
          expect.objectContaining({ label: 'AI on X', topic: 'AI' }),
        ],
        trend: expect.objectContaining({
          id: 'trend_1',
          label: 'AI',
          topic: 'AI',
        }),
      });
    });

    it('getTrendContent passes filters and falls back to empty items', async () => {
      http.get.mockResolvedValue(axiosResponse(undefined));

      const result = await service.getTrendContent({
        limit: 4,
        platform: 'youtube',
      });

      expect(http.get).toHaveBeenCalledWith('/content', {
        params: { limit: 4, platform: 'youtube' },
      });
      expect(result).toEqual({
        items: [],
        summary: {
          connectedPlatforms: [],
          lockedPlatforms: [],
          totalItems: 0,
          totalTrends: 0,
        },
      });
    });

    it('getTrendSources unwraps items with the default limit', async () => {
      http.get.mockResolvedValue(axiosResponse({ items: [{ id: 'src_1' }] }));

      const result = await service.getTrendSources('trend_1');

      expect(http.get).toHaveBeenCalledWith('/trend_1/sources', {
        params: { limit: 5 },
      });
      expect(result).toEqual([{ id: 'src_1' }]);
    });

    it('refreshTrends POSTs and falls back to a failure payload', async () => {
      http.post.mockResolvedValue(axiosResponse(undefined));

      const result = await service.refreshTrends();

      expect(http.post).toHaveBeenCalledWith('/refresh');
      expect(result).toEqual({
        count: 0,
        message: 'Refresh failed',
        success: false,
      });
    });
  });
});

describe('Discovery filter transport', () => {
  it('passes relevance, platform, timeframe and cancellation for hashtag and sound reads', async () => {
    const service = new TrendsService('trends-token');
    const http = installMockHttp(service);
    http.get.mockResolvedValue(axiosResponse({}));
    const signal = new AbortController().signal;
    const options = {
      brandId: 'brand-1',
      relevance: 'brand',
      platform: 'tiktok',
      timeframe: '72h',
      limit: 12,
      signal,
    } as const;
    await service.getTrendingHashtags(options);
    await service.getTrendingSounds(options);
    for (const endpoint of ['/hashtags', '/sounds']) {
      expect(http.get).toHaveBeenCalledWith(endpoint, {
        params: {
          brandId: 'brand-1',
          relevance: 'brand',
          platform: 'tiktok',
          timeframe: '72h',
          limit: 12,
        },
        signal,
      });
    }
  });
});
