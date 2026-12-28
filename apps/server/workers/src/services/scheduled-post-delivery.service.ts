import { CredentialPublishingReadinessService } from '@api/collections/credentials/services/credential-publishing-readiness.service';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { PostEntity } from '@api/collections/posts/entities/post.entity';
import {
  SCHEDULED_POST_ACTION_IDS,
  type ScheduledPostWorkflowInput,
} from '@api/collections/posts/services/scheduled-post-workflow-definition';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import {
  type PublishResult,
  SERVER_TOKENS,
  type ServerCredentialStore,
  type ServerPublisherFactory,
} from '@api/index';
import { createPublishFailedActivity } from '@api/services/activity-recording/publish-failed-activity.util';
import { MediaReadinessService } from '@api/services/media-readiness/media-readiness.service';
import { QuotaService } from '@api/services/quota/quota.service';
import {
  CredentialPlatform,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  createChannelTargetError,
  createFailedPublishResult,
  createRetryScheduledResult,
  getPublishErrorCode,
  getPublishErrorMessage,
  isAmbiguousPublishError,
  isAmbiguousPublishResult,
  logPublishFailure,
  toPublishFailureCause,
} from '@workers/crons/posts/post-publish-error.util';
import {
  POLICY_CHECK_UNAVAILABLE_CODE,
  SCHEDULED_POST_RETRY_BACKOFF_SECONDS,
} from '@workers/services/scheduled-post.constants';
import {
  readPostString,
  resolveAppliedVisibility,
} from '@workers/services/scheduled-post.utils';
import { loadScheduledActionPost } from '@workers/services/scheduled-post-action-load.util';
import { ScheduledPostChannelRecoveryService } from '@workers/services/scheduled-post-channel-recovery.service';
import { recordCheckError } from '@workers/services/scheduled-post-check-error.util';
import type {
  DeliveryGateFailure,
  PostDeliveryIds,
  PreparedPostDelivery,
} from '@workers/services/scheduled-post-delivery.types';
import {
  readDeliveryIds,
  ScheduledPostDeliveryGates,
} from '@workers/services/scheduled-post-delivery-gates';
import {
  readScheduledDeliveryRecord,
  readScheduledDeliveryRequest,
  readScheduledDeliveryResult,
} from '@workers/services/scheduled-post-delivery-input.util';
import { ScheduledPostFailureService } from '@workers/services/scheduled-post-failure.service';
import {
  describeTerminalFailure,
  isScheduledTimeMissed,
} from '@workers/services/scheduled-post-missed.util';
import { planPolicyCheckRetry } from '@workers/services/scheduled-post-policy-check.util';
import { ScheduledPostPreparedUploads } from '@workers/services/scheduled-post-prepared-uploads';
import { ScheduledPostProviderAttempts } from '@workers/services/scheduled-post-provider-attempts';
import {
  type ProviderPublishAttempt,
  type ProviderPublishAttemptRef,
  ProviderPublishAttemptUnavailableError,
  ProviderPublishInFlightError,
  ProviderPublishPersistenceError,
  toAttemptFence,
} from '@workers/services/scheduled-post-provider-receipt.util';
import { ScheduledPostPublishFollowUps } from '@workers/services/scheduled-post-publish-follow-ups';
import {
  buildFailureWrite,
  buildRetryWrite,
  decideRetry,
  describeExhaustedRetries,
  type RetryPlan,
} from '@workers/services/scheduled-post-retry-state.util';
import { deferUnverifiedDelivery } from '@workers/services/scheduled-post-unverified-deferral';
import { ScheduledPostXBilling } from '@workers/services/scheduled-post-x-billing';
import {
  queueLearningPublicationRefreshV1,
  type SchedulerPublishFinalizationInput,
  SchedulerPublishStateService,
  type SchedulerPublishTargetUpdate,
  type SchedulerPublishTransitionGuard,
} from '@workers/services/scheduler-publish-state.service';

/** A terminal validation failure may only move a post that is still queued. */
const TERMINAL_FAILURE_PRIOR_STATES: readonly TargetExecutionState[] = [
  TargetExecutionState.SCHEDULED,
  TargetExecutionState.PUBLISHING,
];

@Injectable()
export class ScheduledPostDeliveryService implements OnModuleInit {
  private readonly constructorName: string = String(this.constructor.name);
  private readonly MAX_RETRY_ATTEMPTS = 3;
  private readonly gates: ScheduledPostDeliveryGates;
  private readonly attempts: ScheduledPostProviderAttempts;
  readonly preparedUploads: ScheduledPostPreparedUploads;

  constructor(
    private readonly logger: LoggerService,
    private readonly postFailureService: ScheduledPostFailureService,
    @Inject(SERVER_TOKENS.credentials)
    credentialsService: ServerCredentialStore,
    organizationsService: OrganizationsService,
    quotaService: QuotaService,
    @Inject(SERVER_TOKENS.publisherFactory)
    publisherFactory: ServerPublisherFactory,
    private readonly systemWorkflowRunner: SystemWorkflowRunnerService,
    private readonly followUps: ScheduledPostPublishFollowUps,
    private readonly schedulerPublishStateService: SchedulerPublishStateService,
    private readonly xBilling: ScheduledPostXBilling,
    publishingReadinessService: CredentialPublishingReadinessService,
    private readonly prisma: PrismaService,
    mediaReadinessService: MediaReadinessService,
    private readonly workflowQueue: WorkflowExecutionQueueService,
    private readonly channelRecovery: ScheduledPostChannelRecoveryService,
  ) {
    this.gates = new ScheduledPostDeliveryGates(
      logger,
      credentialsService,
      organizationsService,
      quotaService,
      publisherFactory,
      publishingReadinessService,
      prisma,
      mediaReadinessService,
      this.xBilling,
    );
    this.attempts = new ScheduledPostProviderAttempts(prisma, logger);
    this.preparedUploads = new ScheduledPostPreparedUploads(
      prisma,
      logger,
      publisherFactory,
      this.gates,
    );
  }

  onModuleInit(): void {
    this.systemWorkflowRunner.registerAction(
      SCHEDULED_POST_ACTION_IDS.DELIVER,
      ({ input, provenance }) =>
        this.publishAction(input, provenance.executionId),
    );
  }

  private async publishAction(
    input: Record<string, unknown>,
    workflowExecutionId: string,
  ): Promise<PublishResult> {
    const request = readScheduledDeliveryRequest(input.request);
    const claim = readScheduledDeliveryRecord(input.claim);
    if (claim.isAlreadyPublished === true) {
      return readScheduledDeliveryResult(claim.publishedResult);
    }
    const post = await loadScheduledActionPost(this.prisma, request);
    if (!post) {
      throw new Error(
        `Scheduled post ${request.postId} is no longer publishable`,
      );
    }
    // The provider's retry hint is spent once the next attempt is scheduled,
    // and it is not part of the delivery outcome later steps read.
    const { retryAfterMs: _retryAfterMs, ...outcome } =
      await this.publishSinglePostAction(
        post,
        request.source,
        workflowExecutionId,
      );
    return outcome;
  }

  private async publishSinglePostAction(
    post: PostEntity,
    source: ScheduledPostWorkflowInput['source'],
    workflowExecutionId: string,
  ): Promise<PublishResult> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    // Decided once: a missed post is refused below. Dating it as tried would
    // let it go out by itself if this run stopped before that.
    const missed = await this.gates.checkNotMissed(post);
    try {
      await this.persistPublishState(post, {
        error: null,
        executionState: TargetExecutionState.PUBLISHING,
        lastAttemptAt: missed ? undefined : new Date(),
      });
    } catch (error: unknown) {
      // The breakout fence denies the entry into PUBLISHING: nothing is reserved, and the
      // target fails for good instead of being swept again.
      const denial = this.gates.breakoutDispatchDenial(post, error, url);
      if (!denial) throw error;
      return await this.failChannel(post, denial);
    }

    const ids = readDeliveryIds(post);

    try {
      // Reserve the occurrence before any gate: only the holder of a fresh
      // reservation may fail the target, so a gate can never race another
      // delivery's provider call or fail an already-published post.
      let attempt: ProviderPublishAttempt;
      try {
        attempt = await this.attempts.reserve(post, workflowExecutionId);
      } catch (error: unknown) {
        // Never record an outcome before the receipt state is known.
        if (error instanceof ProviderPublishInFlightError) throw error;
        throw new ProviderPublishAttemptUnavailableError(post.id, error);
      }
      if (attempt.kind === 'in_flight') {
        throw new ProviderPublishInFlightError(post.id.toString());
      }
      if (attempt.kind === 'replay') {
        // Accepted by the provider: persist it without any credential or gate.
        return await this.persistAcceptedPublish(
          post,
          attempt,
          attempt.result,
          await this.gates.loadRecoveryDelivery(post, source, ids, url),
          workflowExecutionId,
          url,
        );
      }
      return await this.publishReservedAttempt(
        post,
        source,
        ids,
        attempt,
        missed,
        workflowExecutionId,
        url,
      );
    } catch (error: unknown) {
      if (
        error instanceof ProviderPublishPersistenceError ||
        error instanceof ProviderPublishInFlightError ||
        error instanceof ProviderPublishAttemptUnavailableError
      )
        throw error;
      return await this.handlePublishError(post, error);
    }
  }

  /**
   * Gate and publish a reserved attempt. A fresh reservation is released on
   * every exit before the provider call; an unconfirmed attempt is verified
   * before any gate runs.
   */
  private async publishReservedAttempt(
    post: PostEntity,
    source: ScheduledPostWorkflowInput['source'],
    ids: PostDeliveryIds,
    attempt: Extract<
      ProviderPublishAttempt,
      { kind: 'publish' | 'unconfirmed' }
    >,
    missed: DeliveryGateFailure | null,
    workflowExecutionId: string,
    url: string,
  ): Promise<PublishResult> {
    let held: ProviderPublishAttemptRef | null =
      attempt.kind === 'publish' ? attempt : null;
    const release = async (result: PublishResult): Promise<PublishResult> => {
      if (held) await this.attempts.settle(post, held, 'released', url);
      return result;
    };
    const fail = (failure: DeliveryGateFailure): Promise<PublishResult> =>
      this.failChannel(post, failure).then(release);
    try {
      if (held && missed) return await fail(missed);
      const loaded = await this.gates.loadResources(post, ids, url);
      if (!loaded.ok) {
        return await fail(loaded.failure);
      }
      const { credential, organization } = loaded.value;
      const checkCredential = () =>
        this.gates.checkCredential(post, ids, credential, organization, url);
      if (held) {
        const failure = await checkCredential();
        if (failure) return await fail(failure);
      }

      const prepared = await this.gates.prepare(
        post,
        source,
        ids,
        credential,
        organization,
        url,
      );
      if (!prepared.ok) {
        return await fail(prepared.failure);
      }
      const checkContent = () =>
        this.gates.checkContent(post, ids, prepared.value, url);

      if (attempt.kind === 'unconfirmed') {
        // An overdue post is never sent again blind: it may be live already.
        const overdue = await this.gates.checkNotMissed(
          post,
          attempt.attemptStartedAt,
        );
        const resolved = await this.attempts.resolveUnconfirmed(
          post,
          prepared.value,
          attempt,
          workflowExecutionId,
          url,
          !overdue && !this.isRetryBudgetExhausted(post),
        );
        if (resolved.kind === 'in_flight') {
          throw new ProviderPublishInFlightError(post.id.toString());
        }
        if (resolved.kind === 'unconfirmed') {
          // The provider could not confirm the earlier outcome yet: keep
          // verifying it, never spend the publish retry budget on it.
          return await this.deferUnverifiedPublish(
            post,
            resolved.attemptStartedAt,
            workflowExecutionId,
          );
        }
        if (resolved.kind === 'replay') {
          return await this.persistAcceptedPublish(
            post,
            resolved,
            resolved.result,
            prepared.value,
            workflowExecutionId,
            url,
          );
        }
        held = resolved;
        if (this.isRetryBudgetExhausted(post)) {
          // Absence is confirmed (an unverifiable attempt was never claimed)
          // and no retry is left: end FAILED without another provider call.
          return await this.failExhaustedAbsentPublish(
            post,
            resolved,
            workflowExecutionId,
            url,
          );
        }
        const failure =
          overdue ?? (await checkCredential()) ?? (await checkContent());
        if (failure) return await fail(failure);
      } else {
        const failure = await checkContent();
        if (failure) return await fail(failure);
      }

      const providerAttempt = held;
      if (!providerAttempt) {
        throw new Error('Provider publish requires a reserved attempt.');
      }
      // A holder that stalled past its lease may have been taken over by
      // another delivery: confirm the attempt is still ours right before the
      // provider call, or never call it.
      const isOwned = await this.attempts.confirmOwnership(
        post,
        providerAttempt,
      );
      held = null;
      if (!isOwned) {
        throw new ProviderPublishInFlightError(post.id.toString());
      }
      return await this.callProvider(
        post,
        prepared.value,
        providerAttempt,
        workflowExecutionId,
        url,
      );
    } catch (error: unknown) {
      if (
        error instanceof ProviderPublishInFlightError ||
        error instanceof ProviderPublishPersistenceError
      )
        throw error;
      // An unheld (unconfirmed) occurrence may already be published.
      if (!held)
        throw new ProviderPublishAttemptUnavailableError(post.id, error);
      // Record the error while still holding the occurrence, then free it.
      try {
        return await recordCheckError(
          { error, logger: this.logger, post, url, workflowExecutionId },
          (...args) => this.handlePublishError(...args),
        );
      } finally {
        await release(createFailedPublishResult('', getErrorMessage(error)));
      }
    }
  }

  /**
   * A provider that accepted the publish left its receipt, but the post never
   * took it (the write after the provider call failed, and the approval was
   * already PUBLISHED, so no later delivery ran). Apply the recorded result to
   * the post instead of failing or deferring it, so a publish the provider
   * accepted is never lost. Null when no accepted result is recorded.
   *
   * Thread replies go out only if this run's guarded PUBLISHED write applies.
   * No run sends a reply before that write and only one run can win it, so a
   * reply sent here was never sent or parked by the run that crashed.
   */
  async persistRecordedAcceptedPublish(
    post: PostEntity,
    source: ScheduledPostWorkflowInput['source'],
    workflowExecutionId: string,
  ): Promise<PublishResult | null> {
    const attempt = await this.attempts.inspect(post);
    if (attempt.kind !== 'replay') return null;
    await this.attempts.linkRecordedPublish(post, attempt, workflowExecutionId);
    const url = `${this.constructorName} persistRecordedAcceptedPublish`;
    return this.persistAcceptedPublish(
      post,
      attempt,
      attempt.result,
      await this.gates.loadRecoveryDelivery(
        post,
        source,
        readDeliveryIds(post),
        url,
      ),
      workflowExecutionId,
      url,
    );
  }

  async failTerminalValidation(
    post: PostEntity,
    error: unknown,
  ): Promise<PublishResult> {
    const failure = await describeTerminalFailure(this.prisma, post, error);
    const errorMessage = failure.message;

    // Hold the occurrence while failing it, so no delivery can reserve it and
    // reach the provider between this check and the FAILED write.
    const hold = await this.attempts.holdForTerminalFailure(post, errorMessage);
    if (hold.kind === 'kept') return hold.result;

    this.logger.warn('Durable validation rejected queued publishing', {
      error: errorMessage,
      postId: post.id,
    });
    try {
      // Fence the FAILED write on still owning the hold: a stalled hold may
      // have been taken over, and its new owner can publish before our write.
      if (!(await this.attempts.confirmOwnership(post, hold.attempt))) {
        this.logger.warn('Terminal failure hold lost; keeping publishing', {
          error: errorMessage,
          postId: post.id,
        });
        return {
          ...createFailedPublishResult('', errorMessage),
          executionState: TargetExecutionState.PUBLISHING,
        };
      }
      const failed = await this.attemptRetry(
        post,
        false,
        errorMessage,
        failure.code,
        undefined,
        {
          expectedProviderAttempt: toAttemptFence(hold.attempt),
          priorExecutionStates: TERMINAL_FAILURE_PRIOR_STATES,
        },
      );
      if (failed === undefined) {
        // The fenced transition was rejected: the target did not fail.
        return {
          ...createFailedPublishResult('', errorMessage),
          executionState: TargetExecutionState.PUBLISHING,
        };
      }
    } finally {
      await this.attempts.settle(
        post,
        hold.attempt,
        'released',
        `${this.constructorName} failTerminalValidation`,
      );
    }
    this.followUps.emitPublishFailedWebhook(post, errorMessage);

    return createFailedPublishResult('', errorMessage);
  }

  /**
   * The brand Policy check of a due post could not run. The post stays
   * scheduled and the sweep claims it again later, which runs the check again
   * before anything is sent. It fails once the give-up window has passed, when
   * it missed its time, or when it cannot be kept scheduled.
   */
  async retryPolicyCheck(
    post: PostEntity,
    error: Error,
  ): Promise<PublishResult> {
    // A post in PUBLISHING may already be with its provider.
    const plan =
      post.targetExecutionState === TargetExecutionState.SCHEDULED &&
      !(await isScheduledTimeMissed(this.prisma, post))
        ? planPolicyCheckRetry(post)
        : null;
    if (plan?.kind !== 'wait')
      return this.failTerminalValidation(
        post,
        plan ? new Error(plan.message) : error,
      );

    let isWaiting: boolean;
    try {
      isWaiting = await this.persistPublishState(
        post,
        {
          error: createChannelTargetError(
            POLICY_CHECK_UNAVAILABLE_CODE,
            plan.message,
            true,
            plan.firstFailedAt,
          ),
          executionState: TargetExecutionState.SCHEDULED,
          lastAttemptAt: plan.lastAttemptAt,
        },
        plan.message,
        { priorExecutionStates: [TargetExecutionState.SCHEDULED] },
      );
    } catch (persistError: unknown) {
      this.logger.warn('Could not keep a post scheduled for its Policy check', {
        error: getPublishErrorMessage(persistError),
        postId: post.id,
      });
      return this.failTerminalValidation(post, error);
    }
    this.logger.warn('Brand Policy check could not run', {
      isWaiting,
      postId: post.id,
    });
    return createRetryScheduledResult(post.platform ?? '');
  }

  /** Keeps an unverifiable provider outcome PUBLISHING (see the deferral). */
  private deferUnverifiedPublish(
    post: PostEntity,
    attemptStartedAt: Date,
    workflowExecutionId: string,
  ): Promise<PublishResult> {
    return deferUnverifiedDelivery(
      {
        logger: this.logger,
        logPrefix: this.constructorName,
        notifyUnverified: (target, startedAt) =>
          this.postFailureService.notifyPublishUnverified(target, startedAt),
        persistPublishState: (...args) => this.persistPublishState(...args),
      },
      post,
      attemptStartedAt,
      workflowExecutionId,
    );
  }

  private async callProvider(
    post: PostEntity,
    prepared: PreparedPostDelivery,
    attempt: ProviderPublishAttemptRef,
    workflowExecutionId: string,
    url: string,
  ): Promise<PublishResult> {
    let result: PublishResult;
    try {
      // The provider call itself stays in this documented workflow action
      // adapter; the attempt only renews its lease around it.
      result = await this.attempts.publishUnderLease(post, attempt, url, () =>
        this.preparedUploads.publish(post, prepared, attempt, url),
      );
    } catch (error: unknown) {
      // A timeout or dropped connection may hide an accepted publish: keep
      // the attempt for verification on retry instead of releasing it.
      const isAmbiguous = isAmbiguousPublishError(error);
      await this.attempts.settle(
        post,
        attempt,
        isAmbiguous ? 'uncertain' : 'released',
        url,
      );
      if (isAmbiguous && this.isRetryBudgetExhausted(post)) {
        return await this.deferUnverifiedPublish(
          post,
          new Date(),
          workflowExecutionId,
        );
      }
      return await this.handlePublishError(post, error, workflowExecutionId);
    }
    if (!result.success) {
      const isAmbiguous = isAmbiguousPublishResult(result);
      await this.attempts.settle(
        post,
        attempt,
        isAmbiguous ? 'uncertain' : 'released',
        url,
      );
      if (isAmbiguous && this.isRetryBudgetExhausted(post)) {
        return await this.deferUnverifiedPublish(
          post,
          new Date(),
          workflowExecutionId,
        );
      }
      try {
        return await this.handlePublishFailure(
          post,
          result,
          prepared.platform,
          workflowExecutionId,
        );
      } catch (error: unknown) {
        return await this.handlePublishError(post, error, workflowExecutionId);
      }
    }
    await this.attempts.accept(post, attempt, result, url);
    return this.persistAcceptedPublish(
      post,
      attempt,
      result,
      prepared,
      workflowExecutionId,
      url,
    );
  }

  /**
   * Persist a provider-accepted result. From here a failure must never reach
   * the publish retry path, or the next attempt would publish it again.
   */
  private async persistAcceptedPublish(
    post: PostEntity,
    attempt: ProviderPublishAttemptRef,
    result: PublishResult,
    prepared: PreparedPostDelivery | null,
    workflowExecutionId: string,
    url: string,
  ): Promise<PublishResult> {
    let persisted: boolean;
    try {
      persisted = await this.persistProviderSuccess(
        post,
        result,
        prepared,
        workflowExecutionId,
        url,
      );
    } catch (error: unknown) {
      if (!(error instanceof ProviderPublishPersistenceError)) {
        return await this.handlePublishError(post, error, workflowExecutionId);
      }
      this.logger.error(`${url} provider publish persistence failed`, {
        error: getErrorMessage(error.cause),
        externalId: result.externalId,
        postId: post.id.toString(),
        receiptId: attempt.receiptId,
      });
      throw error;
    }
    if (persisted) {
      await this.attempts.markPersisted(post, attempt, result, url);
      await this.xBilling.chargeAcceptedPublish(
        post,
        prepared?.platform ?? readPostString(post, ['platform']),
        result,
      );
    }
    return result;
  }

  private async persistProviderSuccess(
    post: PostEntity,
    result: PublishResult,
    prepared: PreparedPostDelivery | null,
    workflowExecutionId: string,
    url: string,
  ): Promise<boolean> {
    const platform =
      prepared?.platform ?? readPostString(post, ['platform']) ?? '';
    const transitionGuard: SchedulerPublishTransitionGuard = {
      expectedWorkflowExecutionId: workflowExecutionId,
      priorExecutionStates: [TargetExecutionState.PUBLISHING],
    };

    if (!result.externalId) {
      this.logger.warn(`${url} provider returned no external id`, {
        platform,
        postId: post.id.toString(),
      });
    }

    if (result.executionState === TargetExecutionState.PUBLISHING) {
      const persisted = await this.persistAcceptedPublishState(
        result,
        post,
        {
          error: null,
          executionState: TargetExecutionState.PUBLISHING,
          externalId: result.externalId,
          url: result.url || null,
          workflowExecutionId,
        },
        undefined,
        transitionGuard,
      );
      if (!persisted) {
        return false;
      }

      this.logger.log(`${url} post marked PENDING for deferred verification`, {
        platform,
        postId: post.id.toString(),
        publishId: result.externalId,
      });
      return true;
    }

    const isProviderDraft = result.isProviderDraft === true;
    const publishedAt = new Date();
    const persisted = await this.persistAcceptedPublishState(
      result,
      post,
      {
        error: null,
        executionState: TargetExecutionState.PUBLISHED,
        externalId: result.externalId,
        externalShortcode: result.externalShortcode ?? null,
        visibility: resolveAppliedVisibility(result, post),
        ...(!isProviderDraft
          ? { publicationDate: publishedAt, publishedAt }
          : {}),
        url: result.url || null,
        workflowExecutionId,
      },
      undefined,
      transitionGuard,
      !isProviderDraft &&
        result.externalId?.trim() &&
        resolveAppliedVisibility(result, post) === PostVisibility.PUBLIC &&
        result.executionState === TargetExecutionState.PUBLISHED
        ? {
            result: { ...result },
            source: 'ScheduledPostDeliveryService.persistProviderSuccess',
          }
        : undefined,
    );
    if (!persisted) {
      return false;
    }

    await this.followUps.settleThreadChildren(
      post,
      prepared,
      result,
      publishedAt,
      url,
    );

    if (!isProviderDraft) {
      this.followUps.emitPublishPublishedWebhook(post, result, platform);
      this.followUps.scheduleReplyPostWatch(post, result, platform);
    }

    this.logger.log(
      `${url} ${isProviderDraft ? 'created provider draft' : 'published post successfully'}`,
      {
        childrenCount: post.children?.length ?? 0,
        externalId: result.externalId,
        platform,
        postId: post.id.toString(),
      },
    );

    return true;
  }

  /**
   * Persist a provider-accepted publish. A failure is surfaced as
   * ProviderPublishPersistenceError so no caller treats it as a publish error.
   */
  private async persistAcceptedPublishState(
    result: PublishResult,
    ...args: Parameters<ScheduledPostDeliveryService['persistPublishState']>
  ): Promise<boolean> {
    try {
      return await this.persistPublishState(...args);
    } catch (error: unknown) {
      throw new ProviderPublishPersistenceError(
        args[0].id.toString(),
        result.externalId,
        error,
      );
    }
  }

  private async persistPublishState(
    post: PostEntity,
    update: SchedulerPublishTargetUpdate,
    reason?: string,
    guard?: SchedulerPublishTransitionGuard,
    finalization?: SchedulerPublishFinalizationInput,
  ): Promise<boolean> {
    const handled = finalization
      ? await this.schedulerPublishStateService.transitionPost(
          post,
          update,
          reason,
          guard,
          finalization,
        )
      : await this.schedulerPublishStateService.transitionPost(
          post,
          update,
          reason,
          guard,
        );
    if (handled) {
      await queueLearningPublicationRefreshV1(this.workflowQueue, this.logger, {
        organizationId: readPostString(post, ['organizationId']) ?? '',
        credentialId: readPostString(post, ['credentialId']) ?? null,
      });

      return true;
    }

    this.logger.warn('Skipped stale or unauthorized publish transition', {
      expectedWorkflowExecutionId: guard?.expectedWorkflowExecutionId,
      postId: post.id.toString(),
      requestedState: update.executionState,
    });
    return false;
  }

  /**
   * Terminal pre-provider failure. The owner is told through the same
   * POST_FAILED activity as an exhausted provider retry (#5187); only the
   * transition that actually moved the target to FAILED notifies.
   */
  private async failChannel(
    post: PostEntity,
    { activity, code, isRetryable, message, platform }: DeliveryGateFailure,
  ): Promise<PublishResult> {
    const persisted = await this.persistPublishState(
      post,
      {
        error: createChannelTargetError(code, message, isRetryable),
        executionState: TargetExecutionState.FAILED,
      },
      message,
    );
    if (persisted) {
      await this.postFailureService.failChildren(
        post,
        'parent_failed',
        'Parent post failed',
      );
      await this.postFailureService.notifyPublishFailed(
        post,
        activity ?? createPublishFailedActivity(post, message),
      );
      this.followUps.emitPublishFailedWebhook(
        post,
        message,
        platform || undefined,
      );
    }
    return createFailedPublishResult(platform, message);
  }

  /**
   * Terminal failure of an occurrence the provider confirmed absent whose
   * retry budget is spent. The FAILED write is fenced on the claimed receipt,
   * so a takeover can never leave FAILED with an accepted receipt.
   */
  private async failExhaustedAbsentPublish(
    post: PostEntity,
    claimed: ProviderPublishAttemptRef,
    workflowExecutionId: string,
    url: string,
  ): Promise<PublishResult> {
    const message = describeExhaustedRetries(post);
    try {
      const failed = await this.attemptRetry(
        post,
        false,
        message,
        'publish_retries_exhausted',
        workflowExecutionId,
        { expectedProviderAttempt: toAttemptFence(claimed) },
      );
      if (failed === false)
        this.followUps.emitPublishFailedWebhook(post, message);
      if (failed === undefined) {
        return {
          ...createFailedPublishResult('', message),
          executionState: TargetExecutionState.PUBLISHING,
        };
      }
    } finally {
      await this.attempts.settle(post, claimed, 'released', url);
    }
    return createFailedPublishResult('', message);
  }

  /** An uncertain outcome must never turn into FAILED through this budget. */
  private isRetryBudgetExhausted(post: PostEntity): boolean {
    return (post.retryCount || 0) >= this.MAX_RETRY_ATTEMPTS;
  }

  private async attemptRetry(
    post: PostEntity,
    canRetry: boolean,
    errorMessage: string,
    errorCode = getPublishErrorCode(errorMessage),
    workflowExecutionId?: string,
    failureGuard?: SchedulerPublishTransitionGuard,
    plan: RetryPlan | null = null,
  ): Promise<boolean | undefined> {
    const url = `${this.constructorName} attemptRetry`;
    const currentRetryCount = post.retryCount || 0;

    if (canRetry) {
      const retry = buildRetryWrite(
        post,
        errorCode,
        errorMessage,
        plan,
        workflowExecutionId,
      );
      const persisted = await this.persistPublishState(
        post,
        retry.update,
        errorMessage,
        retry.guard,
      );
      if (!persisted) {
        return undefined;
      }

      this.logger.log(
        `${url} will retry post (attempt ${currentRetryCount + 1}/${this.MAX_RETRY_ATTEMPTS}) after ${SCHEDULED_POST_RETRY_BACKOFF_SECONDS}s backoff`,
        { plan, postId: post.id },
      );

      return true;
    }

    const failure = buildFailureWrite(
      errorCode,
      errorMessage,
      workflowExecutionId,
      failureGuard,
    );
    const persisted = await this.persistPublishState(
      post,
      failure.update,
      errorMessage,
      failure.guard,
    );
    if (!persisted) {
      return undefined;
    }
    await this.postFailureService.failChildren(
      post,
      'parent_failed',
      'Parent post failed',
    );
    await this.postFailureService.notifyTerminalFailure(
      post,
      errorCode,
      errorMessage,
    );

    return false;
  }

  private async handlePublishFailure(
    post: PostEntity,
    result: PublishResult,
    platform: CredentialPlatform | string,
    workflowExecutionId?: string,
  ): Promise<PublishResult> {
    const recovery = await this.channelRecovery.recover(
      post,
      toPublishFailureCause(result),
    );
    const { canRetry, errorMessage, plan } = decideRetry(
      post,
      {
        error: result.errorCode ? undefined : recovery.cause,
        message: result.error || 'Max retries reached',
        retryAfterMs: result.retryAfterMs,
      },
      this.MAX_RETRY_ATTEMPTS,
      recovery.plan,
    );

    const scheduledForRetry = await this.attemptRetry(
      post,
      canRetry,
      errorMessage,
      result.errorCode ?? getPublishErrorCode(recovery.cause),
      workflowExecutionId,
      undefined,
      plan,
    );

    if (scheduledForRetry) {
      return createRetryScheduledResult(platform);
    }

    if (scheduledForRetry === undefined) {
      return result;
    }

    this.followUps.emitPublishFailedWebhook(post, errorMessage, platform);
    return result;
  }

  private async handlePublishError(
    post: PostEntity,
    error: unknown,
    workflowExecutionId?: string,
    onNotApplied?: () => never,
  ): Promise<PublishResult> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const recovery = await this.channelRecovery.recover(post, error);
    const { canRetry, errorMessage, isRetryable, plan } = decideRetry(
      post,
      { error: recovery.cause, message: getPublishErrorMessage(error) },
      this.MAX_RETRY_ATTEMPTS,
      recovery.plan,
    );

    logPublishFailure(
      this.logger,
      `${url} failed to publish post`,
      {
        canRetry,
        error: errorMessage,
        isRetryable,
        postId: post.id,
        retryCount: post.retryCount || 0,
      },
      recovery.cause,
    );

    const scheduledForRetry = await this.attemptRetry(
      post,
      canRetry,
      errorMessage,
      getPublishErrorCode(recovery.cause),
      workflowExecutionId,
      undefined,
      plan,
    );

    if (scheduledForRetry) {
      return createRetryScheduledResult('');
    }

    if (scheduledForRetry === undefined) onNotApplied?.();
    else this.followUps.emitPublishFailedWebhook(post, errorMessage);
    return createFailedPublishResult('', errorMessage);
  }
}
