import { randomUUID } from 'node:crypto';
import type {
  AnalyticsCollectionAuthorization,
  AnalyticsCollectionPost,
  SocialAnalyticsCollectionInput,
} from '@api/analytics/analytics-collection-action.types';
import {
  admitAnalyticsCollection,
  isAnalyticsCollectionAuthorizationFailure,
} from '@api/analytics/analytics-collection-authorization';
import {
  attributionFailureFor,
  isAnalyticsAccountFailure,
  resolveAnalyticsCollectionCredential,
} from '@api/analytics/analytics-collection-credential';
import {
  classifyAnalyticsCollectionError,
  missingPostCollectionFailure,
} from '@api/analytics/analytics-collection-state';
import {
  exposureCollectionContext,
  prepareExposureCollectionSource,
} from '@api/analytics/services/analytics-exposure-source.util';
import {
  AccountAnalyticsSnapshotService,
  extractProfileCounts,
} from '@api/endpoints/analytics/account-analytics-snapshot.service';
import {
  SERVER_TOKENS,
  type ServerCredentialStore,
  type ServerInstagramAnalytics,
  type ServerLogger,
  type ServerPostAnalytics,
  type ServerPosts,
  type ServerRemovalAwareAnalytics,
  type ServerSocialAnalytics,
} from '@api/server.dependencies';
import { isInstagramMediaMissingError } from '@api/services/integrations/instagram/utils/instagram-error.util';
import { isMastodonStatusMissingError } from '@api/services/integrations/mastodon/utils/mastodon-error.util';
import { RedditService } from '@api/services/integrations/reddit/services/reddit.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import type {
  AnalyticsPersistenceContext,
  BreakoutPublicationSourceV1,
  ServerAnalyticsCollectionState,
} from '@genfeedai/contracts/interfaces';
import type { LearningPublicationSourceV1 } from '@genfeedai/contracts/interfaces/analytics/outlier-persistence.interface';
import { Traced } from '@libs/tracing/traced';
import { Inject, Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class AnalyticsSocialCollectionService {
  constructor(
    @Inject(SERVER_TOKENS.instagram)
    private readonly instagramService: ServerInstagramAnalytics,
    @Inject(SERVER_TOKENS.linkedIn)
    private readonly linkedInService: ServerSocialAnalytics,
    @Inject(SERVER_TOKENS.mastodon)
    private readonly mastodonService: ServerRemovalAwareAnalytics,
    @Inject(SERVER_TOKENS.tiktok)
    private readonly tiktokService: ServerSocialAnalytics,
    @Inject(SERVER_TOKENS.pinterest)
    private readonly pinterestService: ServerSocialAnalytics,
    @Inject(SERVER_TOKENS.postAnalytics)
    private readonly postAnalyticsService: ServerPostAnalytics,
    @Inject(SERVER_TOKENS.posts)
    private readonly postsService: ServerPosts,
    @Inject(SERVER_TOKENS.analyticsCollectionState)
    private readonly analyticsCollectionState: ServerAnalyticsCollectionState,
    @Inject(SERVER_TOKENS.credentials)
    private readonly credentialsService: ServerCredentialStore,
    @Inject(SERVER_TOKENS.logger)
    private readonly logger: ServerLogger,
    private readonly accountSnapshots: AccountAnalyticsSnapshotService,
    @Inject(RedditService)
    private readonly reddit: Pick<RedditService, 'getPostAnalytics'>,
  ) {}

  async collect(
    data: SocialAnalyticsCollectionInput,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<AnalyticsPersistenceContext> {
    await admitAnalyticsCollection(
      authorization,
      data.posts[0]?.organizationId,
    );
    if (data.posts.length !== 1) {
      throw new Error('Social analytics action requires exactly one post');
    }
    const post = data.posts[0];
    if (!post) {
      throw new Error('Social analytics action requires exactly one post');
    }
    try {
      const context = await this.collectPost(post, authorization);
      await admitAnalyticsCollection(authorization);
      await this.analyticsCollectionState.markReady(
        this.target(data.attemptKey, post),
      );
      await admitAnalyticsCollection(authorization);
      return context;
    } catch (error: unknown) {
      if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
      await admitAnalyticsCollection(authorization);
      const platform = this.platformLabel(post.platform);
      // Only a post that names its own account: a post without one is read with
      // the brand's current account, which cannot see another account's media.
      const network = this.networkMissingPost(post, error);
      if (post.credentialId && network) {
        return this.recordMissingPost(
          data.attemptKey,
          post,
          post.credentialId,
          network,
          authorization,
        );
      }
      const failure = classifyAnalyticsCollectionError(error, platform);
      this.logger.error(
        `Failed to collect ${platform} analytics for post ${post.id}`,
        error,
      );
      await admitAnalyticsCollection(authorization);
      await this.analyticsCollectionState.markFailed(
        this.target(data.attemptKey, post),
        failure,
      );
      if (!failure.isRetryable && !isAnalyticsAccountFailure(failure.code)) {
        await admitAnalyticsCollection(authorization);
        await this.postsService.patch(post.id, { isAnalyticsEnabled: false });
      }
      throw error;
    }
  }

  /**
   * The network that answered that the post does not exist, or null for every
   * other error. The networks not listed do not tell a deleted post from lost
   * access.
   */
  private networkMissingPost(
    post: AnalyticsCollectionPost,
    error: unknown,
  ): ServerRemovalAwareAnalytics | null {
    if (post.platform === CredentialPlatform.INSTAGRAM) {
      return !post.isComment && isInstagramMediaMissingError(error)
        ? this.instagramService
        : null;
    }
    if (post.platform === CredentialPlatform.MASTODON) {
      return isMastodonStatusMissingError(error) ? this.mastodonService : null;
    }
    return null;
  }

  /**
   * The post may have been deleted or archived on its network. That is an
   * outcome of the read, not a fault, so the run ends normally.
   */
  private async recordMissingPost(
    attemptKey: string | undefined,
    post: AnalyticsCollectionPost,
    credentialId: string,
    network: ServerRemovalAwareAnalytics,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<AnalyticsPersistenceContext> {
    const { brandId, organizationId } = post;
    const platform = this.platformLabel(post.platform);
    this.logger.warn(`${platform} could not find post ${post.id}`);
    await this.analyticsCollectionState.markMissing(
      this.target(attemptKey, post),
      missingPostCollectionFailure(platform),
      async () => {
        await admitAnalyticsCollection(authorization);
        return network.isAccountReadable(organizationId, brandId, credentialId);
      },
    );
    return { brandId, credentialId, organizationId };
  }

  private async collectPost(
    post: AnalyticsCollectionPost,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<AnalyticsPersistenceContext> {
    await admitAnalyticsCollection(authorization);
    const resolution = await this.resolveCollectionCredential(
      post,
      authorization,
    );
    const credentialId = resolution.credentialId;
    await admitAnalyticsCollection(authorization);
    const publicationSource =
      await this.postAnalyticsService.prepareLearningObservation({
        organizationId: post.organizationId,
        brandId: post.brandId,
        credentialId,
        postId: post.id,
        platform: post.platform,
        externalId: post.externalId,
      });
    await admitAnalyticsCollection(authorization);
    const exposureSource = await prepareExposureCollectionSource(
      this.postAnalyticsService,
      {
        organizationId: post.organizationId,
        brandId: post.brandId,
        credentialId,
        postId: post.id,
        platform: post.platform,
        externalId: post.externalId,
      },
    );
    const sourceAttemptId = randomUUID(),
      requestStartedAt = new Date();

    switch (post.platform) {
      case CredentialPlatform.INSTAGRAM:
        return this.collectInstagram(
          post,
          credentialId,
          publicationSource,
          sourceAttemptId,
          requestStartedAt,
          exposureSource,
          authorization,
        );
      case CredentialPlatform.TIKTOK:
        return this.collectTikTok(
          post,
          credentialId,
          publicationSource,
          sourceAttemptId,
          requestStartedAt,
          exposureSource,
          authorization,
        );
      case CredentialPlatform.PINTEREST:
        return this.collectPinterest(
          post,
          credentialId,
          publicationSource,
          sourceAttemptId,
          requestStartedAt,
          exposureSource,
          authorization,
        );
      case CredentialPlatform.LINKEDIN:
        return this.collectLinkedIn(
          post,
          credentialId,
          publicationSource,
          sourceAttemptId,
          requestStartedAt,
          exposureSource,
          authorization,
        );
      case CredentialPlatform.REDDIT: {
        await admitAnalyticsCollection(authorization);
        const metrics = await this.reddit.getPostAnalytics(post.externalId);
        const timing = {
          sourceAttemptId,
          requestStartedAt,
          receivedAt: new Date(),
        };
        await admitAnalyticsCollection(authorization);
        const context = {
          organizationId: post.organizationId,
          brandId: post.brandId,
          credentialId,
        };
        await this.postAnalyticsService.processRedditAnalytics(
          post.id,
          metrics,
          {
            ...context,
            ...exposureCollectionContext(exposureSource, timing),
            learningObservation: {
              ...timing,
              ...(publicationSource ? { publicationSource } : {}),
            },
          },
          authorization,
        );
        return context;
      }
      case CredentialPlatform.MASTODON:
        return this.collectMastodon(
          post,
          credentialId,
          publicationSource,
          sourceAttemptId,
          requestStartedAt,
          exposureSource,
          authorization,
        );
      default:
        throw new Error(
          `Unsupported social analytics platform: ${post.platform}`,
        );
    }
  }
  private async collectInstagram(
    post: AnalyticsCollectionPost,
    credentialId: string,
    publicationSource: LearningPublicationSourceV1 | null,
    sourceAttemptId: string,
    requestStartedAt: Date,
    exposureSource: BreakoutPublicationSourceV1 | null,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<AnalyticsPersistenceContext> {
    await admitAnalyticsCollection(authorization);
    const analytics = await this.instagramService[
      post.isComment ? 'getCommentAnalytics' : 'getMediaAnalytics'
    ](post.organizationId, post.brandId, post.externalId, credentialId);
    const receivedAt = new Date();
    await admitAnalyticsCollection(authorization);
    const mediaTypes = {
      CAROUSEL_ALBUM: 'carousel',
      IMAGE: 'image',
      REELS: 'reel',
      VIDEO: 'video',
    } as const;
    await this.postAnalyticsService.processInstagramAnalytics(
      post.id,
      {
        ...analytics,
        mediaType: analytics.mediaType
          ? mediaTypes[analytics.mediaType as keyof typeof mediaTypes]
          : undefined,
      },
      {
        ...exposureCollectionContext(exposureSource, {
          sourceAttemptId,
          requestStartedAt,
          receivedAt,
        }),
        learningObservation: {
          sourceAttemptId,
          requestStartedAt,
          receivedAt,
          ...(publicationSource ? { publicationSource } : {}),
        },
        organizationId: post.organizationId,
        brandId: post.brandId,
        credentialId: credentialId,
      },
      authorization,
    );
    await this.recordSnapshot(post, credentialId, analytics, authorization);
    return {
      organizationId: post.organizationId,
      brandId: post.brandId,
      credentialId,
    };
  }
  private async collectTikTok(
    post: AnalyticsCollectionPost,
    credentialId: string,
    publicationSource: LearningPublicationSourceV1 | null,
    sourceAttemptId: string,
    requestStartedAt: Date,
    exposureSource: BreakoutPublicationSourceV1 | null,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<AnalyticsPersistenceContext> {
    await admitAnalyticsCollection(authorization);
    const analytics = await this.tiktokService.getMediaAnalytics(
      post.organizationId,
      post.brandId,
      post.externalId,
      credentialId,
    );
    const receivedAt = new Date();
    await admitAnalyticsCollection(authorization);
    await this.postAnalyticsService.processTikTokAnalytics(
      post.id,
      {
        ...analytics,
        shares: analytics.shares ?? 0,
      },
      {
        ...exposureCollectionContext(exposureSource, {
          sourceAttemptId,
          requestStartedAt,
          receivedAt,
        }),
        learningObservation: {
          sourceAttemptId,
          requestStartedAt,
          receivedAt,
          ...(publicationSource ? { publicationSource } : {}),
        },
        organizationId: post.organizationId,
        brandId: post.brandId,
        credentialId: credentialId,
      },
      authorization,
    );
    await this.recordSnapshot(post, credentialId, analytics, authorization);
    return {
      organizationId: post.organizationId,
      brandId: post.brandId,
      credentialId,
    };
  }
  private async collectPinterest(
    post: AnalyticsCollectionPost,
    credentialId: string,
    publicationSource: LearningPublicationSourceV1 | null,
    sourceAttemptId: string,
    requestStartedAt: Date,
    exposureSource: BreakoutPublicationSourceV1 | null,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<AnalyticsPersistenceContext> {
    await admitAnalyticsCollection(authorization);
    const analytics = await this.pinterestService.getMediaAnalytics(
      post.organizationId,
      post.brandId,
      post.externalId,
      credentialId,
    );
    const receivedAt = new Date();
    await admitAnalyticsCollection(authorization);
    await this.postAnalyticsService.processPinterestAnalytics(
      post.id,
      analytics,
      {
        ...exposureCollectionContext(exposureSource, {
          sourceAttemptId,
          requestStartedAt,
          receivedAt,
        }),
        learningObservation: {
          sourceAttemptId,
          requestStartedAt,
          receivedAt,
          ...(publicationSource ? { publicationSource } : {}),
        },
        organizationId: post.organizationId,
        brandId: post.brandId,
        credentialId: credentialId,
      },
      authorization,
    );
    await this.recordSnapshot(post, credentialId, analytics, authorization);
    return {
      organizationId: post.organizationId,
      brandId: post.brandId,
      credentialId,
    };
  }
  private async collectLinkedIn(
    post: AnalyticsCollectionPost,
    credentialId: string,
    publicationSource: LearningPublicationSourceV1 | null,
    sourceAttemptId: string,
    requestStartedAt: Date,
    exposureSource: BreakoutPublicationSourceV1 | null,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<AnalyticsPersistenceContext> {
    await admitAnalyticsCollection(authorization);
    const analytics = await this.linkedInService.getMediaAnalytics(
      post.organizationId,
      post.brandId,
      post.externalId,
      credentialId,
    );
    const receivedAt = new Date();
    await admitAnalyticsCollection(authorization);
    await this.postAnalyticsService.processLinkedInAnalytics(
      post.id,
      {
        clicks: analytics.clicks,
        learningMetrics: analytics.learningMetrics,
        comments: analytics.comments,
        engagementRate: analytics.engagementRate,
        impressions: analytics.impressions,
        likes: analytics.likes,
        mediaType: analytics.mediaType,
        memberStatistics: analytics.memberStatistics,
        reach: analytics.reach,
        saves: analytics.saves,
        shares: analytics.shares,
        views: analytics.views,
      },
      {
        ...exposureCollectionContext(exposureSource, {
          sourceAttemptId,
          requestStartedAt,
          receivedAt,
        }),
        learningObservation: {
          sourceAttemptId,
          requestStartedAt,
          receivedAt,
          ...(publicationSource ? { publicationSource } : {}),
        },
        organizationId: post.organizationId,
        brandId: post.brandId,
        credentialId: credentialId,
      },
      authorization,
    );
    await this.recordSnapshot(post, credentialId, analytics, authorization);
    return {
      organizationId: post.organizationId,
      brandId: post.brandId,
      credentialId,
    };
  }
  private async collectMastodon(
    post: AnalyticsCollectionPost,
    credentialId: string,
    publicationSource: LearningPublicationSourceV1 | null,
    sourceAttemptId: string,
    requestStartedAt: Date,
    exposureSource: BreakoutPublicationSourceV1 | null,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<AnalyticsPersistenceContext> {
    await admitAnalyticsCollection(authorization);
    const analytics = await this.mastodonService.getMediaAnalytics(
      post.organizationId,
      post.brandId,
      post.externalId,
      credentialId,
    );
    const receivedAt = new Date();
    await admitAnalyticsCollection(authorization);
    await this.postAnalyticsService.processMastodonAnalytics(
      post.id,
      analytics,
      {
        ...exposureCollectionContext(exposureSource, {
          sourceAttemptId,
          requestStartedAt,
          receivedAt,
        }),
        learningObservation: {
          sourceAttemptId,
          requestStartedAt,
          receivedAt,
          ...(publicationSource ? { publicationSource } : {}),
        },
        organizationId: post.organizationId,
        brandId: post.brandId,
        credentialId: credentialId,
      },
      authorization,
    );
    await this.recordSnapshot(post, credentialId, analytics, authorization);
    return {
      organizationId: post.organizationId,
      brandId: post.brandId,
      credentialId,
    };
  }

  private async resolveCollectionCredential(
    post: AnalyticsCollectionPost,
    authorization?: AnalyticsCollectionAuthorization,
  ) {
    await admitAnalyticsCollection(authorization);
    const resolution = await resolveAnalyticsCollectionCredential({
      brandId: post.brandId,
      credentialId: post.credentialId,
      lookup: this.credentialsService,
      organizationId: post.organizationId,
      platform: post.platform,
    });
    if (
      resolution.kind === 'ambiguous' ||
      resolution.kind === 'missing' ||
      resolution.kind === 'mismatch'
    ) {
      throw Object.assign(
        new Error(attributionFailureFor(resolution.kind).message),
        {
          analyticsFailure: attributionFailureFor(resolution.kind),
          status: 409,
        },
      );
    }
    return resolution;
  }

  private async recordSnapshot(
    post: AnalyticsCollectionPost,
    credentialId: string,
    analytics: unknown,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    await admitAnalyticsCollection(authorization);
    const counts = extractProfileCounts(analytics);
    await this.accountSnapshots.upsertDailySnapshot({
      brandId: post.brandId,
      credentialId,
      organizationId: post.organizationId,
      platform: post.platform,
      ...counts,
    });
    await admitAnalyticsCollection(authorization);
  }

  private platformLabel(platform: CredentialPlatform): string {
    return platform.charAt(0).toUpperCase() + platform.slice(1);
  }

  private target(
    attemptKey: string | undefined,
    post: AnalyticsCollectionPost,
  ) {
    return {
      attemptKey,
      brandId: post.brandId,
      id: post.id,
      organizationId: post.organizationId,
      platform: post.platform,
    };
  }
}
