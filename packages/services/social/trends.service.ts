import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import type {
  ILeaderboardOptions,
  ITrend,
  ITrendHashtag,
  ITrendingHashtagOptions,
  ITrendingSoundOptions,
  ITrendPreferences,
  ITrendSound,
  ITrendVideo,
  ITrendVideoCover,
  ITrendVideoPlayback,
  IViralVideoOptions,
} from '@genfeedai/contracts/interfaces';
import { Trend } from '@genfeedai/models/analytics/trend.model';
import type {
  RefreshTrendsResponse,
  TrendContentResponse,
  TrendCorpusFreshnessHealth,
  TrendDetailData,
  TrendItem,
  TrendSourceItem,
  TrendsResponse,
} from '@genfeedai/props/trends/trends-page.props';
import { BaseService } from '@services/core/base.service';
import {
  deserializeCollection,
  deserializeResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';
import { getJsonApiErrorMember } from '@services/core/json-api-error-message';

function readErrorStatus(error: unknown): number | undefined {
  const member = getJsonApiErrorMember(error)?.status;
  if (member !== undefined) {
    return member;
  }
  const { response, status } = (error ?? {}) as {
    response?: { status?: unknown };
    status?: unknown;
  };
  const raw = response?.status ?? status;
  return typeof raw === 'number' ? raw : undefined;
}

/** Which stored row a trend media id names. */
export type TrendMediaKind = 'reference' | 'source_post' | 'video';

export type TrendVideoPlaybackResult =
  | ({ status: 'ready' } & ITrendVideoPlayback)
  | { status: 'upgrade' }
  | { status: 'unavailable' };

export class TrendsService extends BaseService<Trend> {
  constructor(token: string) {
    super(API_ENDPOINTS.TRENDS, token, Trend);
  }

  public static getInstance(token: string): TrendsService {
    return BaseService.getDataServiceInstance(TrendsService, token);
  }

  async getPreferences(): Promise<ITrendPreferences | null> {
    const response = await this.instance.get<{
      preferences?: ITrendPreferences;
    }>('preferences');
    return response.data?.preferences || null;
  }

  async getTrendingTopics(): Promise<ITrend[]> {
    const response = await this.instance.get('/');
    return deserializeCollection<ITrend>(response.data);
  }

  async savePreferences(
    preferences: ITrendPreferences & { brandId?: string },
  ): Promise<ITrendPreferences> {
    const response = await this.instance.put<{
      preferences?: ITrendPreferences;
    }>('preferences', preferences);
    return response.data?.preferences || preferences;
  }

  /**
   * Get viral videos across platforms or for a specific platform
   * @param options - Filter options for viral videos
   * @returns List of viral videos sorted by viral score
   */
  async getViralVideos(
    options: IViralVideoOptions & { signal?: AbortSignal } = {},
  ): Promise<ITrendVideo[]> {
    const params: Record<string, string | number> = {};
    if (options.relevance) params.relevance = options.relevance;
    if (options.brandId) params.brandId = options.brandId;
    if (options.platform) {
      params.platform = options.platform;
    }
    if (options.limit) {
      params.limit = options.limit;
    }
    if (options.timeframe) {
      params.timeframe = options.timeframe;
    }

    const response = await this.instance.get<{ videos?: ITrendVideo[] }>(
      '/videos',
      { params, signal: options.signal },
    );
    return response.data?.videos || [];
  }

  /**
   * Asks for a playable copy of a TikTok or Instagram trend video. The server
   * saves the clip on first play for paid plans; every refusal is an answer the
   * player shows, so none of them throws.
   */
  async getVideoPlayback(
    videoId: string,
    signal?: AbortSignal,
  ): Promise<TrendVideoPlaybackResult> {
    return this.postPlayback(
      `/videos/${encodeURIComponent(videoId)}/playback`,
      signal,
    );
  }

  /**
   * The same first-play copy for a Discovery feed tile, which carries a source
   * reference id instead of a trend video id.
   */
  async getReferencePlayback(
    referenceId: string,
    signal?: AbortSignal,
  ): Promise<TrendVideoPlaybackResult> {
    return this.postPlayback(
      `/references/${encodeURIComponent(referenceId)}/playback`,
      signal,
    );
  }

  /**
   * The same first-play copy for a followed creator's post in the feed.
   */
  async getSourcePostPlayback(
    postId: string,
    signal?: AbortSignal,
  ): Promise<TrendVideoPlaybackResult> {
    return this.postPlayback(
      `/source-posts/${encodeURIComponent(postId)}/playback`,
      signal,
    );
  }

  /**
   * Asks the server to repair a TikTok cover whose signed link expired. The
   * kind names which row the id belongs to, as for playback. Resolves to null
   * when the platform has no cover for it.
   */
  async repairCover(
    id: string,
    kind: TrendMediaKind,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const segment =
      kind === 'reference'
        ? 'references'
        : kind === 'source_post'
          ? 'source-posts'
          : 'videos';
    try {
      const response = await this.instance.post<ITrendVideoCover>(
        `/${segment}/${encodeURIComponent(id)}/cover`,
        undefined,
        { signal },
      );
      return response.data?.thumbnailUrl ?? null;
    } catch (error: unknown) {
      const status = readErrorStatus(error);
      if (typeof status === 'number' && status < 500) {
        return null;
      }
      throw error;
    }
  }

  private async postPlayback(
    path: string,
    signal?: AbortSignal,
  ): Promise<TrendVideoPlaybackResult> {
    try {
      const response = await this.instance.post<ITrendVideoPlayback>(
        path,
        undefined,
        { signal },
      );
      return { status: 'ready', ...response.data };
    } catch (error: unknown) {
      const status = readErrorStatus(error);
      if (status === 403) {
        return { status: 'upgrade' };
      }
      if (typeof status === 'number' && status < 500) {
        return { status: 'unavailable' };
      }
      throw error;
    }
  }

  /**
   * Get cross-platform viral leaderboard
   * @param options - Leaderboard filter options
   * @returns Top viral videos across all platforms
   */
  async getViralLeaderboard(
    options: ILeaderboardOptions = {},
  ): Promise<ITrendVideo[]> {
    const params: Record<string, string | number> = {};
    if (options.timeframe) {
      params.timeframe = options.timeframe;
    }
    if (options.limit) {
      params.limit = options.limit;
    }

    const response = await this.instance.get<{ leaderboard?: ITrendVideo[] }>(
      '/leaderboard',
      { params },
    );
    return response.data?.leaderboard || [];
  }

  /**
   * Get trending hashtags for a platform
   * @param options - Filter options for hashtags
   * @returns List of trending hashtags sorted by virality score
   */
  async getTrendingHashtags(
    options: ITrendingHashtagOptions & { signal?: AbortSignal } = {},
  ): Promise<ITrendHashtag[]> {
    const params: Record<string, string | number> = {};
    if (options.relevance) params.relevance = options.relevance;
    if (options.brandId) params.brandId = options.brandId;
    if (options.timeframe) params.timeframe = options.timeframe;
    if (options.platform) {
      params.platform = options.platform;
    }
    if (options.limit) {
      params.limit = options.limit;
    }

    const response = await this.instance.get<{ hashtags?: ITrendHashtag[] }>(
      '/hashtags',
      { params, signal: options.signal },
    );
    return response.data?.hashtags || [];
  }

  /**
   * Get trending sounds (TikTok-specific)
   * @param options - Filter options for sounds
   * @returns List of trending sounds sorted by usage count
   */
  async getTrendingSounds(
    options: ITrendingSoundOptions & { signal?: AbortSignal } = {},
  ): Promise<ITrendSound[]> {
    const params: Record<string, string | number> = {};
    if (options.relevance) params.relevance = options.relevance;
    if (options.brandId) params.brandId = options.brandId;
    if (options.timeframe) params.timeframe = options.timeframe;
    if (options.platform) params.platform = options.platform;
    if (options.limit) {
      params.limit = options.limit;
    }

    const response = await this.instance.get<{ sounds?: ITrendSound[] }>(
      '/sounds',
      { params, signal: options.signal },
    );
    return response.data?.sounds || [];
  }

  /**
   * Get trends with full discovery data (summary + platform access control)
   * Matches GET /trends controller with platform/refresh query params
   */
  async getTrendsDiscovery(options?: {
    brandId?: string;
    relevance?: 'market' | 'brand';
    platform?: string;
    timeframe?: IViralVideoOptions['timeframe'];
    signal?: AbortSignal;
  }): Promise<TrendsResponse> {
    const params: Record<string, string> = {};
    if (options?.platform) {
      params.platform = options.platform;
    }

    if (options?.brandId) params.brandId = options.brandId;
    if (options?.relevance) params.relevance = options.relevance;
    if (options?.timeframe) params.timeframe = options.timeframe;
    const response = await this.instance.get<TrendsResponse>('/discovery', {
      params,
      signal: options?.signal,
    });
    return (
      response.data || {
        summary: {
          connectedPlatforms: [],
          lockedPlatforms: [],
          totalTrends: 0,
        },
        trends: [],
      }
    );
  }

  async getCorpusFreshnessHealth(
    signal?: AbortSignal,
  ): Promise<TrendCorpusFreshnessHealth> {
    const response = await this.instance.get<TrendCorpusFreshnessHealth>(
      '/corpus/health',
      { signal },
    );
    return response.data;
  }

  async getTrendById(trendId: string): Promise<TrendDetailData> {
    // The controller returns `trend` and `relatedTrends` as JSON:API
    // documents (via serializeSingle/serializeCollection), matching every
    // other single-resource endpoint's response shape. `analysis` is a
    // plain object -- it never goes through a serializer.
    const response = await this.instance.get<{
      analysis: TrendDetailData['analysis'];
      relatedTrends: JsonApiResponseDocument;
      trend: JsonApiResponseDocument;
    }>(`/${trendId}`);

    return {
      analysis: response.data.analysis,
      relatedTrends: deserializeCollection<TrendItem>(
        response.data.relatedTrends,
      ),
      trend: deserializeResource<TrendItem>(response.data.trend),
    };
  }

  async getTrendContent(options?: {
    brandId?: string;
    platform?: string;
    limit?: number;
  }): Promise<TrendContentResponse> {
    const params: Record<string, string | number> = {};
    if (options?.brandId) params.brandId = options.brandId;
    if (options?.platform) {
      params.platform = options.platform;
    }
    if (options?.limit) {
      params.limit = options.limit;
    }

    const response = await this.instance.get<TrendContentResponse>('/content', {
      params,
    });

    return (
      response.data || {
        items: [],
        summary: {
          connectedPlatforms: [],
          lockedPlatforms: [],
          totalItems: 0,
          totalTrends: 0,
        },
      }
    );
  }

  async getTrendSources(
    trendId: string,
    limit: number = 5,
  ): Promise<TrendSourceItem[]> {
    const response = await this.instance.get<{ items?: TrendSourceItem[] }>(
      `/${trendId}/sources`,
      {
        params: { limit },
      },
    );
    return response.data?.items || [];
  }

  async refreshTrends(): Promise<RefreshTrendsResponse> {
    const response =
      await this.instance.post<RefreshTrendsResponse>('/refresh');
    return (
      response.data || { count: 0, message: 'Refresh failed', success: false }
    );
  }
}
