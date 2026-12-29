import { randomUUID } from 'node:crypto';
import { isReportedMissing } from '@api/analytics/analytics-batch';
import type {
  AnalyticsCollectionAuthorization,
  TwitterAnalyticsCollectionInput,
} from '@api/analytics/analytics-collection-action.types';
import {
  admitAnalyticsCollection,
  isAnalyticsCollectionAuthorizationFailure,
} from '@api/analytics/analytics-collection-authorization';
import {
  exposureCollectionContext,
  prepareExposureCollectionSource,
} from '@api/analytics/services/analytics-exposure-source.util';
import type { CapturedReplyAnalyticsService } from '@api/analytics/services/captured-reply-analytics.service';
import {
  AccountAnalyticsSnapshotService,
  extractProfileCounts,
} from '@api/endpoints/analytics/account-analytics-snapshot.service';
import {
  SERVER_TOKENS,
  type ServerCredentialStore,
  type ServerLogger,
  type ServerPostAnalytics,
  type ServerTwitterAnalytics,
} from '@api/server.dependencies';
import { readTwitterHttpStatus } from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import { CredentialPlatform } from '@genfeedai/contracts';
import type {
  AnalyticsCollectionAttemptRef,
  AnalyticsPersistenceContext,
  BreakoutPublicationSourceV1,
  ServerAnalyticsCollectionState,
} from '@genfeedai/contracts/interfaces';
import type { LearningPublicationSourceV1 } from '@genfeedai/contracts/interfaces/analytics/outlier-persistence.interface';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { Inject, Injectable } from '@nestjs/common';
import {
  classifyAnalyticsCollectionError,
  delayedAnalyticsCollectionFailure,
  missingPostCollectionFailure,
} from '../analytics-collection-state';

type TwitterBatchOutcome = {
  readyTargets: AnalyticsCollectionAttemptRef[];
  delayedTargets: AnalyticsCollectionAttemptRef[];
  failedTargets: AnalyticsCollectionAttemptRef[];
  firstProcessingError: unknown;
};
@Traced()
@Injectable()
export class AnalyticsTwitterCollectionService {
  constructor(
    @Inject(SERVER_TOKENS.twitter)
    private readonly twitterService: ServerTwitterAnalytics,
    @Inject(SERVER_TOKENS.postAnalytics)
    private readonly postAnalyticsService: ServerPostAnalytics,
    @Inject(SERVER_TOKENS.credentials)
    private readonly credentialsService: ServerCredentialStore,
    @Inject(SERVER_TOKENS.analyticsCollectionState)
    private readonly analyticsCollectionState: ServerAnalyticsCollectionState,
    @Inject(SERVER_TOKENS.logger)
    private readonly logger: ServerLogger,
    private readonly accountSnapshots: AccountAnalyticsSnapshotService,
  ) {}

  async collect(
    data: TwitterAnalyticsCollectionInput,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<AnalyticsPersistenceContext> {
    await admitAnalyticsCollection(
      authorization,
      data.posts[0]?.organizationId,
    );
    const { posts } = data;

    this.logger.log(
      `Processing Twitter analytics batch for ${posts.length} posts`,
    );

    // Posts whose outcome has already been recorded. The outer catch is a
    // batch-level handler; without this it would overwrite per-post results.
    const settledPostIds = new Set<string>();

    try {
      const credential = await this.resolveCollectionCredential(
        data,
        authorization,
      );

      await admitAnalyticsCollection(authorization);
      const accessToken = await this.resolveAccessToken(
        posts[0],
        credential.id,
      );
      await admitAnalyticsCollection(authorization);
      const tweetIds = posts.map((post) => post.externalId);
      const observations = new Map<
        string,
        LearningPublicationSourceV1 | null
      >();
      for (const post of posts) {
        await admitAnalyticsCollection(authorization);
        observations.set(
          post.id,
          await this.postAnalyticsService.prepareLearningObservation({
            organizationId: post.organizationId,
            brandId: post.brandId,
            credentialId: credential.id,
            postId: post.id,
            platform: CredentialPlatform.TWITTER,
            externalId: post.externalId,
          }),
        );
      }
      const exposureSources = new Map<
        string,
        BreakoutPublicationSourceV1 | null
      >();
      for (const post of posts) {
        await admitAnalyticsCollection(authorization);
        exposureSources.set(
          post.id,
          await prepareExposureCollectionSource(this.postAnalyticsService, {
            organizationId: post.organizationId,
            brandId: post.brandId,
            credentialId: credential.id,
            postId: post.id,
            platform: CredentialPlatform.TWITTER,
            externalId: post.externalId,
          }),
        );
      }
      await admitAnalyticsCollection(authorization);
      const sourceAttemptId = randomUUID(),
        requestStartedAt = new Date();
      const analyticsMap = await this.readBatchWithTokenRefresh(
        tweetIds,
        accessToken,
        posts[0],
        credential.id,
        authorization,
      );

      const receivedAt = new Date();
      await admitAnalyticsCollection(authorization);
      const {
        readyTargets,
        delayedTargets,
        failedTargets,
        firstProcessingError,
      } = await this.persistTwitterBatch(
        data,
        analyticsMap,
        observations,
        credential.id,
        sourceAttemptId,
        requestStartedAt,
        receivedAt,
        settledPostIds,
        exposureSources,
        authorization,
      );
      await admitAnalyticsCollection(authorization);
      await this.analyticsCollectionState.markReadyBatch(readyTargets);
      if (delayedTargets.length > 0) {
        await admitAnalyticsCollection(authorization);
        await this.analyticsCollectionState.markFailedBatch(
          delayedTargets,
          delayedAnalyticsCollectionFailure('Twitter'),
        );
      }
      if (failedTargets.length > 0) {
        await admitAnalyticsCollection(authorization);
        await this.analyticsCollectionState.markFailedBatch(
          failedTargets,
          classifyAnalyticsCollectionError(firstProcessingError, 'Twitter'),
        );
      }

      if (firstProcessingError) {
        throw firstProcessingError;
      }
      // A post X returned no metrics for is recorded above as a retryable
      // `metrics_delayed` outcome and picked up again by the collection
      // schedule. It is an expected state, so it ends the run without a fault.

      this.logger.log(
        `Twitter analytics batch completed - processed ${readyTargets.length}/${posts.length} posts`,
      );

      if (readyTargets.length > 0)
        await this.recordSnapshot(data, analyticsMap, authorization);
      await admitAnalyticsCollection(authorization);
      return {
        organizationId: posts[0].organizationId,
        brandId: posts[0].brandId,
        credentialId: credential.id,
      };
    } catch (error: unknown) {
      if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
      await admitAnalyticsCollection(authorization);
      await this.markUnsettled(data, settledPostIds, error);
      if (!this.isRateLimitError(error)) {
        this.logger.error(
          `Failed to process Twitter analytics batch for ${posts.length} posts`,
          error,
        );
      }

      throw error;
    }
  }

  /** Collects one captured reply, whose numbers belong to its comment. */
  async collectReply(
    data: TwitterAnalyticsCollectionInput,
    replies: Pick<CapturedReplyAnalyticsService, 'record' | 'recordFailure'>,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<AnalyticsPersistenceContext> {
    const [reply] = data.posts;
    if (!reply) throw new Error('Twitter analytics action requires a reply');
    const { brandId, externalId, id, organizationId } = reply;
    const target = {
      brandId,
      credentialId: data.credentialId,
      id,
      organizationId,
    };
    try {
      const credential = await this.resolveCollectionCredential(
        data,
        authorization,
      );
      const accessToken = await this.resolveAccessToken(reply, credential.id);
      await admitAnalyticsCollection(authorization, organizationId, brandId);
      const found = await this.readBatchWithTokenRefresh(
        [externalId],
        accessToken,
        reply,
        credential.id,
        authorization,
      );
      await admitAnalyticsCollection(authorization);
      const analytics = found.get(externalId);
      if (analytics) await replies.record(target, analytics);
      else
        await replies.recordFailure(
          target,
          isReportedMissing(found, externalId)
            ? missingPostCollectionFailure('X')
            : delayedAnalyticsCollectionFailure('Twitter'),
        );
      return { brandId, credentialId: credential.id, organizationId };
    } catch (error: unknown) {
      if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
      await replies.recordFailure(
        target,
        classifyAnalyticsCollectionError(error, 'Twitter'),
      );
      throw error;
    }
  }

  private async readBatchWithTokenRefresh(
    tweetIds: string[],
    accessToken: string,
    post: TwitterAnalyticsCollectionInput['posts'][number],
    credentialId: string,
    authorization?: AnalyticsCollectionAuthorization,
  ) {
    try {
      return await this.twitterService.getMediaAnalyticsBatch(
        tweetIds,
        accessToken,
      );
    } catch (error: unknown) {
      if (readTwitterHttpStatus(error) !== 401) throw error;
      // A provider can invalidate a bearer before its recorded expiry. Retry only the read.
      await admitAnalyticsCollection(
        authorization,
        post.organizationId,
        post.brandId,
      );
      const fresh = await this.twitterService.refreshToken(
        post.organizationId,
        post.brandId,
        credentialId,
      );
      if (!fresh.accessToken) throw error;
      await admitAnalyticsCollection(
        authorization,
        post.organizationId,
        post.brandId,
      );
      return this.twitterService.getMediaAnalyticsBatch(
        tweetIds,
        EncryptionUtil.decrypt(fresh.accessToken),
      );
    }
  }

  private async recordSnapshot(
    data: TwitterAnalyticsCollectionInput,
    analyticsMap: Awaited<
      ReturnType<ServerTwitterAnalytics['getMediaAnalyticsBatch']>
    >,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<void> {
    const firstPost = data.posts[0];
    if (!firstPost) return;
    await admitAnalyticsCollection(authorization);
    await this.accountSnapshots.upsertDailySnapshot({
      brandId: firstPost.brandId,
      credentialId: data.credentialId,
      organizationId: firstPost.organizationId,
      platform: CredentialPlatform.TWITTER,
      ...extractProfileCounts(
        [...analyticsMap.values()].find((value) => value != null),
      ),
    });
  }

  private async markUnsettled(
    data: TwitterAnalyticsCollectionInput,
    settledPostIds: ReadonlySet<string>,
    error: unknown,
  ): Promise<void> {
    const failure = classifyAnalyticsCollectionError(error, 'Twitter');
    const unsettledPosts = data.posts.filter(
      (post) => !settledPostIds.has(post.id),
    );
    if (unsettledPosts.length > 0) {
      await this.analyticsCollectionState.markFailedBatch(
        unsettledPosts.map((post) => ({
          attemptKey: data.attemptKey,
          brandId: post.brandId,
          id: post.id,
          organizationId: post.organizationId,
          platform: CredentialPlatform.TWITTER,
        })),
        failure,
      );
    }
  }

  private async persistTwitterBatch(
    data: TwitterAnalyticsCollectionInput,
    analyticsMap: Awaited<
      ReturnType<ServerTwitterAnalytics['getMediaAnalyticsBatch']>
    >,
    observations: Map<string, LearningPublicationSourceV1 | null>,
    credentialId: string,
    sourceAttemptId: string,
    requestStartedAt: Date,
    receivedAt: Date,
    settledPostIds: Set<string>,
    exposureSources: Map<string, BreakoutPublicationSourceV1 | null>,
    authorization?: AnalyticsCollectionAuthorization,
  ): Promise<TwitterBatchOutcome> {
    const { posts } = data;
    const readyTargets: AnalyticsCollectionAttemptRef[] = [];
    const delayedTargets: AnalyticsCollectionAttemptRef[] = [];
    const failedTargets: AnalyticsCollectionAttemptRef[] = [];
    let firstProcessingError: unknown;

    for (const post of posts) {
      await admitAnalyticsCollection(authorization);
      const analytics = analyticsMap.get(post.externalId);
      const target: AnalyticsCollectionAttemptRef = {
        attemptKey: data.attemptKey,
        brandId: post.brandId,
        id: post.id,
        organizationId: post.organizationId,
        platform: CredentialPlatform.TWITTER,
      };

      if (!analytics && isReportedMissing(analyticsMap, post.externalId)) {
        this.logger.warn(`X could not find post ${post.id}`);
        // The read that reported it also confirmed the login, so proving it
        // costs no further paid request.
        await this.analyticsCollectionState.markMissing(
          target,
          missingPostCollectionFailure('X'),
          async () => true,
        );
        settledPostIds.add(post.id);
        continue;
      }

      if (!analytics) {
        this.logger.warn(
          `No analytics found for tweet ${post.externalId} (post ${post.id})`,
        );
        delayedTargets.push(target);
        settledPostIds.add(post.id);
        continue;
      }

      // Per-post isolation. Persistence runs inside the loop while the
      // batch outcome is only written after it, so an unguarded throw on
      // post N escaped to the outer catch and marked posts 1..N-1 FAILED
      // even though their analytics had already been written — the retry
      // then re-processed rows that had succeeded.
      try {
        await this.postAnalyticsService.processTwitterAnalytics(
          post.id,
          analytics,
          {
            ...exposureCollectionContext(exposureSources.get(post.id), {
              sourceAttemptId,
              requestStartedAt,
              receivedAt,
            }),
            learningObservation: {
              sourceAttemptId,
              requestStartedAt,
              receivedAt,
              ...(observations.get(post.id)
                ? { publicationSource: observations.get(post.id) ?? undefined }
                : {}),
            },
            organizationId: post.organizationId,
            brandId: post.brandId,
            credentialId,
          },
          authorization,
        );
        readyTargets.push(target);
      } catch (error: unknown) {
        if (isAnalyticsCollectionAuthorizationFailure(error)) throw error;
        firstProcessingError ??= error;
        this.logger.error(
          `Failed to process Twitter analytics for post ${post.id}`,
          error,
        );
        failedTargets.push(target);
      }
      settledPostIds.add(post.id);
    }

    return {
      readyTargets,
      delayedTargets,
      failedTargets,
      firstProcessingError,
    };
  }
  private async resolveCollectionCredential(
    data: TwitterAnalyticsCollectionInput,
    authorization?: AnalyticsCollectionAuthorization,
  ) {
    await admitAnalyticsCollection(authorization);
    const { posts, credentialId } = data;
    if (posts.length !== 1) {
      throw new Error('Twitter analytics action requires exactly one post');
    }

    const firstPost = posts[0];
    const credential = firstPost
      ? await this.credentialsService.resolveBrandAccount({
          brandId: firstPost.brandId,
          credentialId,
          organizationId: firstPost.organizationId,
          platform: CredentialPlatform.TWITTER,
        })
      : null;

    if (!credential) {
      this.logger.error(`Credential ${credentialId} not found`);
      throw new Error(`Credential ${credentialId} not found`);
    }

    return credential;
  }

  /**
   * Impressions and organic metrics are only served to the author's own OAuth2
   * user token, so collection uses the account's token — refreshed when it is
   * about to expire — rather than the app bearer.
   */
  private async resolveAccessToken(
    post: TwitterAnalyticsCollectionInput['posts'][number],
    credentialId: string,
  ): Promise<string> {
    const { accessToken } = await this.twitterService.getValidCredential(
      post.organizationId,
      post.brandId,
      credentialId,
    );
    if (!accessToken) {
      throw new Error('Twitter analytics credential missing accessToken');
    }

    return EncryptionUtil.decrypt(accessToken);
  }

  private isRateLimitError(error: unknown): boolean {
    return isRecord(error) && 'rateLimitReset' in error;
  }
}
