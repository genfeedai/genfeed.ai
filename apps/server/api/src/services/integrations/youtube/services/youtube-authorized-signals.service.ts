import { assertYoutubeAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { SocialWarmupEnrollmentsService } from '@api/collections/social-warmup-enrollments/services/social-warmup-enrollments.service';
import {
  CACHE_PATTERNS,
  CACHE_TAGS,
  SCOPED_CACHE_TAGS,
} from '@api/common/constants/cache-patterns.constants';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { CacheService } from '@api/services/cache/cache.service';
import { buildGenfeedPublishEvidence } from '@api/services/integrations/_shared/authorized-signals-genfeed-evidence.util';
import {
  retryProviderRequest,
  settleProviderRequest,
} from '@api/services/integrations/_shared/authorized-signals-request.util';
import { resolveAuthorizedGrantedScopes } from '@api/services/integrations/_shared/authorized-signals-scope.util';
import { resolveAuthorizedSignalsSnapshotState } from '@api/services/integrations/_shared/authorized-signals-state.util';
import {
  persistAuthorizedSnapshot,
  readStoredAuthorizedSnapshot,
} from '@api/services/integrations/_shared/authorized-signals-storage.util';
import { YoutubeAuthService } from '@api/services/integrations/youtube/services/modules/youtube-auth.service';
import {
  getYoutubeRetryAfterMs,
  isYoutubeAuthorizationError,
  isYoutubeChannelSelectionError,
  isYoutubeRateLimitError,
  isYoutubeScopeError,
} from '@api/services/integrations/youtube/utils/youtube-error.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import {
  type YoutubeAuthorizedSignalEvidence,
  type YoutubeAuthorizedSignalReason,
  type YoutubeAuthorizedSignalsSnapshot,
  type YoutubeOwnedUploadSignal,
  type YoutubeOwnedVideoAnalyticsSignal,
  youtubeAuthorizedSignalsSnapshotSchema,
} from '@genfeedai/contracts/api-types/contracts/youtube-authorized-signals.contract';
import { readString } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { HttpException, Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import {
  dataRequiredScopes,
  hasExactGrantedScope,
  hasYoutubeDataScope,
  type PlatformEvidenceKey,
  parseIsoDurationSeconds,
  publishRequiredScopes,
  readIsoTimestamp,
  readIsoToUnixSeconds,
  readNonNegativeInteger,
  readNonNegativeNumber,
  YoutubeAuthorizedSignalsEvidenceMapper,
  type YoutubeChannelNode,
  YT_ANALYTICS_READONLY_SCOPE,
} from './youtube-authorized-signals-evidence.mapper';

const YOUTUBE_AUTHORIZED_SIGNALS_CACHE_TTL_SECONDS = 5 * 60;
const YOUTUBE_STALE_SIGNALS_CACHE_TTL_SECONDS = 60;
const YOUTUBE_AUTHORIZED_SIGNALS_STORAGE_KEY = 'youtubeAuthorized';
const YOUTUBE_AUTHORIZATION_STORAGE_KEY = 'youtubeAuthorization';
const YOUTUBE_SIGNAL_MAX_ATTEMPTS = 2;
const YOUTUBE_SIGNAL_RETRY_FALLBACK_MS = 1_000;
const YOUTUBE_SIGNAL_RETRY_MAX_MS = 5_000;
const YOUTUBE_SIGNAL_REQUEST_TIMEOUT_MS = 10_000;
const YOUTUBE_VIDEO_LIMIT = 20;
const YOUTUBE_DATA_API = 'https://www.googleapis.com/youtube/v3';
const YOUTUBE_ANALYTICS_API = 'https://youtubeanalytics.googleapis.com/v2';

interface YoutubeChannelListResponse {
  items?: YoutubeChannelNode[];
}

interface YoutubePlaylistItemsResponse {
  items?: Array<{
    contentDetails?: { videoId?: unknown; videoPublishedAt?: unknown };
    snippet?: {
      publishedAt?: unknown;
      resourceId?: { videoId?: unknown };
      title?: unknown;
    };
  }>;
  nextPageToken?: unknown;
}

interface YoutubeVideosResponse {
  items?: Array<{
    contentDetails?: { duration?: unknown };
    id?: unknown;
    snippet?: { publishedAt?: unknown; title?: unknown };
    statistics?: {
      commentCount?: unknown;
      likeCount?: unknown;
      viewCount?: unknown;
    };
  }>;
}

interface YoutubeTotalResultsResponse {
  items?: unknown[];
  pageInfo?: { totalResults?: unknown };
}

interface YoutubeAnalyticsResponse {
  columnHeaders?: Array<{ name?: unknown }>;
  rows?: unknown[][];
}

export interface RefreshYoutubeAuthorizedSignalsParams {
  /**
   * Raw (plaintext) OAuth access token from a just-completed token exchange.
   * Used verbatim — never decrypted — so callers must not pass the encrypted
   * persisted credential token here; omit it to use the stored credential.
   */
  accessToken?: string;
  credentialId: string;
  force?: boolean;
  grantedScopes?: readonly string[] | string;
  organizationId: string;
}

type YoutubeAuthorizedRefreshContext = {
  accessToken: string;
  cacheKey: string;
  credential: CredentialDocument;
  genfeedEvidence: YoutubeAuthorizedSignalEvidence;
  grantedScopes: string[];
  organizationId: string;
  previousSnapshot: YoutubeAuthorizedSignalsSnapshot | undefined;
  refreshAttemptedAt: string;
};

type YoutubeChannelSelection = {
  channel?: YoutubeChannelNode;
  reason?: YoutubeAuthorizedSignalReason;
};

function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

@Traced()
@Injectable()
export class YoutubeAuthorizedSignalsService {
  private readonly constructorName = this.constructor.name;
  private readonly evidenceMapper =
    new YoutubeAuthorizedSignalsEvidenceMapper();

  constructor(
    private readonly cacheService: CacheService,
    private readonly credentialsService: CredentialsService,
    private readonly httpService: HttpService,
    private readonly loggerService: LoggerService,
    private readonly prisma: PrismaService,
    private readonly socialWarmupEnrollmentsService: SocialWarmupEnrollmentsService,
    private readonly youtubeAuthService: YoutubeAuthService,
  ) {}

  async refresh(
    params: RefreshYoutubeAuthorizedSignalsParams,
  ): Promise<YoutubeAuthorizedSignalsSnapshot> {
    assertYoutubeAvailable();
    const credential = await this.credentialsService.findOne({
      id: params.credentialId,
      organizationId: params.organizationId,
      platform: CredentialPlatform.YOUTUBE,
    });

    if (!credential) {
      throw new NotFoundException('YouTube credential');
    }

    const previousSnapshot = this.readStoredSnapshot(credential);
    const cacheKey = CACHE_PATTERNS.YOUTUBE_AUTHORIZED_SIGNALS_SINGLE(
      credential.id,
    );

    if (!params.force) {
      const cached = await this.cacheService.get<unknown>(cacheKey);
      const cachedSnapshot =
        youtubeAuthorizedSignalsSnapshotSchema.safeParse(cached);
      if (cachedSnapshot.success) {
        return cachedSnapshot.data;
      }
    }

    const refreshAttemptedAt = new Date().toISOString();
    const grantedScopes = this.resolveGrantedScopes(
      params.grantedScopes,
      credential,
      previousSnapshot,
    );
    const genfeedEvidence = await buildGenfeedPublishEvidence({
      credentialId: credential.id,
      key: 'genfeed-publish-outcomes-observed',
      limit: YOUTUBE_VIDEO_LIMIT,
      observedAt: refreshAttemptedAt,
      organizationId: params.organizationId,
      prisma: this.prisma,
    });

    if (!credential.isConnected && !params.accessToken) {
      return await this.persistSnapshot(
        credential,
        params.organizationId,
        cacheKey,
        this.buildRevokedSnapshot(
          credential.id,
          grantedScopes,
          previousSnapshot,
          genfeedEvidence,
          refreshAttemptedAt,
        ),
      );
    }

    let accessToken: string;
    try {
      accessToken = await this.resolveAccessToken(params, credential);
    } catch (error: unknown) {
      if (this.isAuthorizationFailure(error)) {
        return await this.persistSnapshot(
          credential,
          params.organizationId,
          cacheKey,
          this.buildRevokedSnapshot(
            credential.id,
            grantedScopes,
            previousSnapshot,
            genfeedEvidence,
            refreshAttemptedAt,
          ),
        );
      }
      throw error;
    }

    return await this.fetchAndPersistSnapshot({
      accessToken,
      cacheKey,
      credential,
      genfeedEvidence,
      grantedScopes,
      organizationId: params.organizationId,
      previousSnapshot,
      refreshAttemptedAt,
    });
  }

  private async fetchAndPersistSnapshot(
    input: YoutubeAuthorizedRefreshContext,
  ): Promise<YoutubeAuthorizedSignalsSnapshot> {
    const {
      accessToken,
      cacheKey,
      credential,
      genfeedEvidence,
      grantedScopes,
      organizationId,
      previousSnapshot,
      refreshAttemptedAt,
    } = input;
    const channelResult = hasYoutubeDataScope(grantedScopes)
      ? await this.settle(() => this.fetchChannels(accessToken))
      : { error: undefined, value: undefined };

    if (
      channelResult.error &&
      this.isAuthorizationFailure(channelResult.error)
    ) {
      return await this.persistSnapshot(
        credential,
        organizationId,
        cacheKey,
        this.buildRevokedSnapshot(
          credential.id,
          grantedScopes,
          previousSnapshot,
          genfeedEvidence,
          refreshAttemptedAt,
        ),
      );
    }

    const selected = this.resolveChannelSelection(
      grantedScopes,
      channelResult,
      credential.externalId,
    );
    const channelEvidence = this.evidenceMapper.buildChannelEvidence(
      grantedScopes,
      channelResult,
      selected,
      previousSnapshot,
      refreshAttemptedAt,
    );
    const nativeAgeEvidence = this.evidenceMapper.buildNativeAccountAgeEvidence(
      channelEvidence,
      grantedScopes,
      previousSnapshot,
      refreshAttemptedAt,
    );
    const publishingEvidence =
      this.evidenceMapper.buildPublishingCapabilityEvidence(
        grantedScopes,
        selected.channel,
        selected.reason,
        channelResult.error,
        previousSnapshot,
        refreshAttemptedAt,
      );

    const accountActivityEvidence = await this.buildAccountActivityEvidence(
      accessToken,
      grantedScopes,
      selected,
      previousSnapshot,
      refreshAttemptedAt,
    );

    const uploadsPlaylistId = readString(
      selected.channel?.contentDetails?.relatedPlaylists?.uploads,
    );
    const shouldFetchUploads =
      hasYoutubeDataScope(grantedScopes) &&
      selected.reason === undefined &&
      Boolean(uploadsPlaylistId);

    const uploadsResult = shouldFetchUploads
      ? await this.settle(() =>
          this.fetchOwnedUploads(accessToken, uploadsPlaylistId ?? ''),
        )
      : {
          error: selected.reason ? undefined : channelResult.error,
          value: undefined,
        };

    const ownedUploadsEvidence = this.evidenceMapper.buildOwnedUploadsEvidence(
      grantedScopes,
      uploadsResult,
      selected.reason,
      previousSnapshot,
      refreshAttemptedAt,
    );
    const firstUploadEvidence = this.evidenceMapper.buildFirstUploadEvidence(
      ownedUploadsEvidence,
      refreshAttemptedAt,
    );

    const videoIds =
      ownedUploadsEvidence.key === 'owned-uploads-snapshot'
        ? (ownedUploadsEvidence.value?.videos ?? []).map((video) => video.id)
        : [];
    const analyticsResult = await this.settleAnalytics(
      accessToken,
      grantedScopes,
      selected,
      videoIds,
    );

    const analyticsEvidence = this.evidenceMapper.buildAnalyticsEvidence(
      grantedScopes,
      analyticsResult,
      selected.reason,
      ownedUploadsEvidence,
      previousSnapshot,
      refreshAttemptedAt,
    );

    const evidence: YoutubeAuthorizedSignalEvidence[] = [
      channelEvidence,
      ownedUploadsEvidence,
      publishingEvidence,
      analyticsEvidence,
      firstUploadEvidence,
      nativeAgeEvidence,
      ...accountActivityEvidence,
      genfeedEvidence,
    ];
    const snapshot = youtubeAuthorizedSignalsSnapshotSchema.parse({
      credentialId: credential.id,
      evidence,
      grantedScopes,
      platform: CredentialPlatform.YOUTUBE,
      refreshAttemptedAt,
      state: resolveAuthorizedSignalsSnapshotState(
        evidence,
        'owned-uploads-snapshot',
      ),
    });

    return await this.persistSnapshot(
      credential,
      organizationId,
      cacheKey,
      snapshot,
    );
  }

  private resolveChannelSelection(
    grantedScopes: string[],
    channelResult: {
      error?: unknown;
      value?: { channels: YoutubeChannelNode[] };
    },
    externalId: string | null | undefined,
  ): YoutubeChannelSelection {
    let selected: YoutubeChannelSelection;
    if (!hasYoutubeDataScope(grantedScopes)) {
      selected = { reason: 'missing_scope' };
    } else if (channelResult.error) {
      selected = {};
    } else {
      selected = this.selectChannel(
        channelResult.value?.channels ?? [],
        externalId,
      );
    }
    if (
      !selected.channel &&
      isYoutubeChannelSelectionError(channelResult.error)
    ) {
      selected.reason = 'channel_selection_required';
    }
    return selected;
  }

  private async resolveAccessToken(
    params: RefreshYoutubeAuthorizedSignalsParams,
    credential: CredentialDocument,
  ): Promise<string> {
    if (params.accessToken) {
      return params.accessToken;
    }

    if (credential.brandId) {
      // Refresh the account whose signals are being read, not the brand's
      // default one — a brand may hold several YouTube channels.
      const oauthClient = await this.youtubeAuthService.refreshToken(
        params.organizationId,
        credential.brandId,
        credential.id,
      );
      const refreshed = readString(oauthClient.credentials.access_token);
      if (refreshed) {
        return refreshed;
      }
    }

    const storedToken = credential.accessToken;
    if (!storedToken) {
      throw new Error('YouTube credential is missing an access token');
    }
    return EncryptionUtil.decrypt(storedToken);
  }

  private async fetchChannels(
    accessToken: string,
  ): Promise<{ channels: YoutubeChannelNode[] }> {
    const response = await firstValueFrom(
      this.httpService.get<YoutubeChannelListResponse>(
        `${YOUTUBE_DATA_API}/channels`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          params: {
            maxResults: 50,
            mine: true,
            part: 'snippet,statistics,brandingSettings,contentDetails,status',
          },
          timeout: YOUTUBE_SIGNAL_REQUEST_TIMEOUT_MS,
        },
      ),
    );

    return {
      channels: Array.isArray(response.data?.items) ? response.data.items : [],
    };
  }

  private async settleAnalytics(
    accessToken: string,
    grantedScopes: string[],
    selected: YoutubeChannelSelection,
    videoIds: string[],
  ) {
    const channelId = readString(selected.channel?.id);
    if (
      !hasExactGrantedScope(grantedScopes, YT_ANALYTICS_READONLY_SCOPE) ||
      selected.reason !== undefined ||
      !channelId
    ) {
      return { error: undefined, value: undefined };
    }

    return await this.settle(() =>
      this.fetchAnalytics(accessToken, channelId, videoIds),
    );
  }

  /** Channel setup, subscriptions and likes, in snapshot order. */
  private async buildAccountActivityEvidence(
    accessToken: string,
    grantedScopes: string[],
    selected: YoutubeChannelSelection,
    previousSnapshot: YoutubeAuthorizedSignalsSnapshot | undefined,
    observedAt: string,
  ): Promise<YoutubeAuthorizedSignalEvidence[]> {
    const [playlists, subscriptions, likes] =
      await this.fetchAccountActivityTotals(
        accessToken,
        grantedScopes,
        selected.reason,
      );

    return [
      this.evidenceMapper.buildChannelSetupEvidence(
        grantedScopes,
        selected.channel,
        playlists,
        selected.reason,
        previousSnapshot,
        observedAt,
      ),
      this.evidenceMapper.buildTotalCountEvidence(
        'subscriptions-platform-signal',
        grantedScopes,
        subscriptions,
        selected.reason,
        previousSnapshot,
        observedAt,
      ),
      this.evidenceMapper.buildTotalCountEvidence(
        'likes-platform-signal',
        grantedScopes,
        likes,
        selected.reason,
        previousSnapshot,
        observedAt,
      ),
    ];
  }

  /** Playlists, subscriptions and liked videos of the authorized account. */
  private async fetchAccountActivityTotals(
    accessToken: string,
    grantedScopes: string[],
    selectionReason: YoutubeAuthorizedSignalReason | undefined,
  ) {
    const noRequest = { error: undefined, value: undefined };
    if (!hasYoutubeDataScope(grantedScopes) || selectionReason) {
      return [noRequest, noRequest, noRequest] as const;
    }

    return await Promise.all([
      this.settle(() =>
        this.fetchTotalResults(accessToken, 'playlists', { mine: true }),
      ),
      this.settle(() =>
        this.fetchTotalResults(accessToken, 'subscriptions', { mine: true }),
      ),
      this.settle(() =>
        this.fetchTotalResults(accessToken, 'videos', { myRating: 'like' }),
      ),
    ]);
  }

  private async fetchTotalResults(
    accessToken: string,
    resource: 'playlists' | 'subscriptions' | 'videos',
    filter: Record<string, string | boolean>,
  ): Promise<{ count: number }> {
    const response = await firstValueFrom(
      this.httpService.get<YoutubeTotalResultsResponse>(
        `${YOUTUBE_DATA_API}/${resource}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          params: { ...filter, maxResults: 1, part: 'id' },
          timeout: YOUTUBE_SIGNAL_REQUEST_TIMEOUT_MS,
        },
      ),
    );

    return {
      count:
        readNonNegativeInteger(response.data?.pageInfo?.totalResults) ??
        (Array.isArray(response.data?.items) ? response.data.items.length : 0),
    };
  }

  private selectChannel(
    channels: YoutubeChannelNode[],
    externalId: string | null | undefined,
  ): {
    channel?: YoutubeChannelNode;
    reason?: YoutubeAuthorizedSignalReason;
  } {
    if (channels.length === 0) {
      return { reason: 'empty_response' };
    }

    const selectedId = readString(externalId);
    if (selectedId) {
      const matched = channels.find(
        (channel) => readString(channel.id) === selectedId,
      );
      if (matched) {
        return { channel: matched };
      }
      return { reason: 'channel_selection_required' };
    }

    if (channels.length > 1) {
      return { reason: 'channel_selection_required' };
    }

    return { channel: channels[0] };
  }

  private async fetchOwnedUploads(
    accessToken: string,
    uploadsPlaylistId: string,
  ): Promise<{
    hasMore: boolean;
    rawCount: number;
    videos: YoutubeOwnedUploadSignal[];
  }> {
    const playlistResponse = await firstValueFrom(
      this.httpService.get<YoutubePlaylistItemsResponse>(
        `${YOUTUBE_DATA_API}/playlistItems`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          params: {
            maxResults: YOUTUBE_VIDEO_LIMIT,
            part: 'snippet,contentDetails',
            playlistId: uploadsPlaylistId,
          },
          timeout: YOUTUBE_SIGNAL_REQUEST_TIMEOUT_MS,
        },
      ),
    );
    const items = Array.isArray(playlistResponse.data?.items)
      ? playlistResponse.data.items
      : [];
    const videoIds = items
      .map(
        (item) =>
          readString(item.contentDetails?.videoId) ??
          readString(item.snippet?.resourceId?.videoId),
      )
      .filter((id): id is string => Boolean(id));

    if (videoIds.length === 0) {
      return {
        hasMore: typeof playlistResponse.data?.nextPageToken === 'string',
        rawCount: items.length,
        videos: [],
      };
    }

    const videosResponse = await firstValueFrom(
      this.httpService.get<YoutubeVideosResponse>(
        `${YOUTUBE_DATA_API}/videos`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          params: {
            id: videoIds.join(','),
            part: 'id,snippet,contentDetails,statistics',
          },
          timeout: YOUTUBE_SIGNAL_REQUEST_TIMEOUT_MS,
        },
      ),
    );
    const videos = (videosResponse.data?.items ?? []).flatMap((item) => {
      const mapped = this.mapOwnedUpload(item);
      return mapped ? [mapped] : [];
    });

    return {
      hasMore: typeof playlistResponse.data?.nextPageToken === 'string',
      rawCount: items.length,
      videos,
    };
  }

  private mapOwnedUpload(item: {
    contentDetails?: { duration?: unknown };
    id?: unknown;
    snippet?: { publishedAt?: unknown; title?: unknown };
    statistics?: {
      commentCount?: unknown;
      likeCount?: unknown;
      viewCount?: unknown;
    };
  }): YoutubeOwnedUploadSignal | undefined {
    const id = readString(item.id);
    if (!id) {
      return undefined;
    }

    const durationSeconds = parseIsoDurationSeconds(
      item.contentDetails?.duration,
    );
    return {
      commentCount: readNonNegativeInteger(item.statistics?.commentCount),
      createTime: readIsoToUnixSeconds(item.snippet?.publishedAt),
      durationSeconds,
      id,
      likeCount: readNonNegativeInteger(item.statistics?.likeCount),
      mediaType:
        durationSeconds === undefined
          ? undefined
          : durationSeconds <= 60
            ? 'short'
            : 'video',
      publishedAt: readIsoTimestamp(item.snippet?.publishedAt),
      title: readString(item.snippet?.title),
      viewCount: readNonNegativeInteger(item.statistics?.viewCount),
    };
  }

  private async fetchAnalytics(
    accessToken: string,
    channelId: string,
    videoIds: string[],
  ): Promise<{ videos: YoutubeOwnedVideoAnalyticsSignal[] }> {
    const end = new Date();
    const start = new Date(end.getTime() - 28 * 24 * 60 * 60 * 1000);
    const params: Record<string, string | number> = {
      dimensions: 'video',
      endDate: isoDate(end),
      ids: `channel==${channelId}`,
      maxResults: YOUTUBE_VIDEO_LIMIT,
      metrics:
        'views,averageViewDuration,averageViewPercentage,impressions,impressionsClickThroughRate',
      sort: '-views',
      startDate: isoDate(start),
    };
    if (videoIds.length > 0) {
      params.filters = `video==${videoIds.join(',')}`;
    }

    try {
      const response = await firstValueFrom(
        this.httpService.get<YoutubeAnalyticsResponse>(
          `${YOUTUBE_ANALYTICS_API}/reports`,
          {
            headers: { Authorization: `Bearer ${accessToken}` },
            params,
            timeout: YOUTUBE_SIGNAL_REQUEST_TIMEOUT_MS,
          },
        ),
      );
      return { videos: this.mapAnalyticsRows(response.data) };
    } catch (error: unknown) {
      if (isYoutubeScopeError(error) || isYoutubeAuthorizationError(error)) {
        throw error;
      }

      const fallback = await firstValueFrom(
        this.httpService.get<YoutubeAnalyticsResponse>(
          `${YOUTUBE_ANALYTICS_API}/reports`,
          {
            headers: { Authorization: `Bearer ${accessToken}` },
            params: {
              dimensions: 'video',
              endDate: isoDate(end),
              ids: `channel==${channelId}`,
              maxResults: YOUTUBE_VIDEO_LIMIT,
              metrics: 'views,averageViewDuration,averageViewPercentage',
              sort: '-views',
              startDate: isoDate(start),
              ...(videoIds.length > 0
                ? { filters: `video==${videoIds.join(',')}` }
                : {}),
            },
            timeout: YOUTUBE_SIGNAL_REQUEST_TIMEOUT_MS,
          },
        ),
      );
      return { videos: this.mapAnalyticsRows(fallback.data) };
    }
  }

  private mapAnalyticsRows(
    data: YoutubeAnalyticsResponse | undefined,
  ): YoutubeOwnedVideoAnalyticsSignal[] {
    const headers = (data?.columnHeaders ?? [])
      .map((header) => readString(header.name))
      .filter((name): name is string => Boolean(name));
    const indexOf = (name: string): number => headers.indexOf(name);

    return (data?.rows ?? []).flatMap((row) => {
      const id = readString(row[indexOf('video')]);
      if (!id) {
        return [];
      }

      return [
        {
          averageViewDurationSeconds: readNonNegativeInteger(
            row[indexOf('averageViewDuration')],
          ),
          averageViewPercentage: readNonNegativeNumber(
            row[indexOf('averageViewPercentage')],
          ),
          id,
          impressions: readNonNegativeInteger(row[indexOf('impressions')]),
          impressionsClickThroughRate: readNonNegativeNumber(
            row[indexOf('impressionsClickThroughRate')],
          ),
          views: readNonNegativeInteger(row[indexOf('views')]),
        },
      ];
    });
  }

  private async requestWithRetry<T>(request: () => Promise<T>): Promise<T> {
    return retryProviderRequest(request, {
      getDelayMs: (error, attempt) =>
        getYoutubeRetryAfterMs(
          error,
          YOUTUBE_SIGNAL_RETRY_FALLBACK_MS * 2 ** attempt,
          YOUTUBE_SIGNAL_RETRY_MAX_MS,
        ),
      isRetryable: isYoutubeRateLimitError,
      maxAttempts: YOUTUBE_SIGNAL_MAX_ATTEMPTS,
    });
  }

  private async settle<T>(
    request: () => Promise<T>,
  ): Promise<{ error?: unknown; value?: T }> {
    return settleProviderRequest(this.requestWithRetry(request));
  }

  private isAuthorizationFailure(error: unknown): boolean {
    if (isYoutubeChannelSelectionError(error) || isYoutubeScopeError(error)) {
      return false;
    }
    if (error instanceof HttpException && error.getStatus() === 401) {
      return true;
    }
    return isYoutubeAuthorizationError(error);
  }

  private buildRevokedSnapshot(
    credentialId: string,
    grantedScopes: string[],
    previousSnapshot: YoutubeAuthorizedSignalsSnapshot | undefined,
    genfeedEvidence: YoutubeAuthorizedSignalEvidence,
    refreshAttemptedAt: string,
  ): YoutubeAuthorizedSignalsSnapshot {
    const keys: PlatformEvidenceKey[] = [
      'channel-fields-platform-signal',
      'owned-uploads-snapshot',
      'publishing-capability-snapshot',
      'owned-video-analytics-snapshot',
      'first-upload-platform-signal',
      'native-account-age',
      'channel-setup-platform-signal',
      'subscriptions-platform-signal',
      'likes-platform-signal',
    ];
    const evidence = keys.map((key) => {
      const previous = previousSnapshot?.evidence.find(
        (item) => item.key === key,
      );
      if (previous) {
        return {
          ...previous,
          reason: 'authorization_revoked' as const,
          scope: this.evidenceMapper.buildScope(
            this.requiredScopesForKey(key, grantedScopes),
            grantedScopes,
          ),
          staleAt: refreshAttemptedAt,
          status: 'revoked' as const,
        };
      }

      return {
        ...this.evidenceMapper.buildUnavailableEvidence(
          key,
          this.requiredScopesForKey(key, grantedScopes),
          grantedScopes,
          undefined,
          undefined,
          refreshAttemptedAt,
        ),
        reason: 'authorization_revoked' as const,
        staleAt: refreshAttemptedAt,
        status: 'revoked' as const,
      };
    });

    return youtubeAuthorizedSignalsSnapshotSchema.parse({
      credentialId,
      evidence: [...evidence, genfeedEvidence],
      grantedScopes,
      platform: CredentialPlatform.YOUTUBE,
      refreshAttemptedAt,
      state: 'revoked',
    });
  }

  private requiredScopesForKey(
    key: PlatformEvidenceKey,
    grantedScopes: string[],
  ): string[] {
    if (key === 'publishing-capability-snapshot') {
      return publishRequiredScopes(grantedScopes);
    }
    if (key === 'owned-video-analytics-snapshot') {
      return [YT_ANALYTICS_READONLY_SCOPE];
    }
    return dataRequiredScopes(grantedScopes);
  }

  private resolveGrantedScopes(
    explicitScopes: readonly string[] | string | undefined,
    credential: Pick<CredentialDocument, 'grantedScopes' | 'warmupSignals'>,
    previousSnapshot: YoutubeAuthorizedSignalsSnapshot | undefined,
  ): string[] {
    return resolveAuthorizedGrantedScopes({
      authorizationStorageKey: YOUTUBE_AUTHORIZATION_STORAGE_KEY,
      credential,
      credentialScopes: credential.grantedScopes,
      explicitScopes,
      previousSnapshot,
    });
  }

  private readStoredSnapshot(
    credential: CredentialDocument,
  ): YoutubeAuthorizedSignalsSnapshot | undefined {
    return readStoredAuthorizedSnapshot(
      credential,
      YOUTUBE_AUTHORIZED_SIGNALS_STORAGE_KEY,
      youtubeAuthorizedSignalsSnapshotSchema,
    );
  }

  private async persistSnapshot(
    credential: CredentialDocument,
    organizationId: string,
    cacheKey: string,
    snapshot: YoutubeAuthorizedSignalsSnapshot,
  ): Promise<YoutubeAuthorizedSignalsSnapshot> {
    return await persistAuthorizedSnapshot({
      authorizationStorageKey: YOUTUBE_AUTHORIZATION_STORAGE_KEY,
      cacheKey,
      cacheService: this.cacheService,
      cacheTags: [
        CACHE_TAGS.YOUTUBE_AUTHORIZED_SIGNALS,
        SCOPED_CACHE_TAGS.YOUTUBE_AUTHORIZED_SIGNALS(organizationId),
      ],
      credential,
      credentialsService: this.credentialsService,
      freshTtlSeconds: YOUTUBE_AUTHORIZED_SIGNALS_CACHE_TTL_SECONDS,
      loggerName: this.constructorName,
      loggerService: this.loggerService,
      organizationId,
      signalsStorageKey: YOUTUBE_AUTHORIZED_SIGNALS_STORAGE_KEY,
      snapshot,
      staleTtlSeconds: YOUTUBE_STALE_SIGNALS_CACHE_TTL_SECONDS,
      syncEnrollment: (params) =>
        this.socialWarmupEnrollmentsService.syncYoutubeAuthorizedSnapshot(
          params,
        ),
    });
  }
}
