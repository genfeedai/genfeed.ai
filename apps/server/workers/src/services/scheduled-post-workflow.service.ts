import { bindLearningPublicationV1 } from '@api/collections/content-learning/services/learning-artifact-binding.helper';
import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import {
  buildScheduledPostFailureWorkflowDefinition,
  buildScheduledPostWorkflowDefinition,
  isScheduledPostWorkflowSource,
  SCHEDULED_POST_ACTION_IDS,
  SCHEDULED_POST_WORKFLOW_ID,
  type ScheduledPostWorkflowInput,
} from '@api/collections/posts/services/scheduled-post-workflow-definition';
import {
  type SystemWorkflowActionRequest,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { toWorkflowFailureReason } from '@api/collections/workflows/utils/workflow-failure-reason.util';
import {
  PublishApprovalsService,
  type PublishResult,
  scopedWhere,
} from '@api/index';
import { PUBLISH_DESTINATION_DISCONNECTED_MESSAGE } from '@api/publish-approvals/publish-destination-disconnected.constants';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { isDatabaseClientText } from '@api/services/agent-orchestrator/tools/agent-tool-failure.util';
import { BRAND_POLICY_CHECK_UNAVAILABLE_MESSAGE } from '@api/services/brand-publish-policy/brand-policy-check.constants';
import { EmailMediaUrlService } from '@api/services/email-media/email-media-url.service';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
  IngredientCategory,
  PublishApprovalStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { PostRepeatSchedulerService } from '@workers/services/post-repeat-scheduler.service';
import { SCHEDULED_POST_UNSETTLED_APPROVAL_MESSAGE } from '@workers/services/scheduled-post.constants';
import {
  formatAccountHandle,
  readPostString,
} from '@workers/services/scheduled-post.utils';
import { ScheduledPostDeliveryService } from '@workers/services/scheduled-post-delivery.service';
import { ScheduledPostDiscoveryService } from '@workers/services/scheduled-post-discovery.service';
import { ScheduledPostExecutionGuardService } from '@workers/services/scheduled-post-execution-guard.service';
import { ScheduledPostFailureService } from '@workers/services/scheduled-post-failure.service';
import { retryPolicyCheck } from '@workers/services/scheduled-post-policy-check';
import { deferKeptUnsettledApproval } from '@workers/services/scheduled-post-unsettled-approval';

type ScheduledPostClaim = {
  executionStartedAt: string | null;
  isAlreadyPublished: boolean;
  publishedResult: PublishResult;
};

/** A post links a handful of media; this only bounds the card's lookup. */
const LINKED_MEDIA_LOOKUP_LIMIT = 50;

const UNKNOWN_FAILURE_REASON =
  'Scheduled publish workflow failed before finalization.';

@Injectable()
export class ScheduledPostWorkflowService implements OnModuleInit {
  constructor(
    private readonly activityRecorder: ActivityRecorderService,
    private readonly deliveryService: ScheduledPostDeliveryService,
    private readonly discoveryService: ScheduledPostDiscoveryService,
    private readonly emailMediaUrls: EmailMediaUrlService,
    private readonly executionGuard: ScheduledPostExecutionGuardService,
    private readonly logger: LoggerService,
    private readonly postFailureService: ScheduledPostFailureService,
    private readonly publishApprovalsService: PublishApprovalsService,
    private readonly prisma: PrismaService,
    private readonly repeatScheduler: PostRepeatSchedulerService,
    private readonly runner: SystemWorkflowRunnerService,
  ) {}

  onModuleInit(): void {
    this.runner.registerAction(SCHEDULED_POST_ACTION_IDS.CLAIM, (request) =>
      this.claim(request),
    );
    this.runner.registerAction(SCHEDULED_POST_ACTION_IDS.FAIL, (request) =>
      this.fail(request),
    );
    this.runner.registerAction(SCHEDULED_POST_ACTION_IDS.FINALIZE, (request) =>
      this.finalize(request),
    );
    this.runner.registerWorkflow(buildScheduledPostWorkflowDefinition());
    this.runner.registerWorkflow(buildScheduledPostFailureWorkflowDefinition());
    this.runner.terminalFailures.register(
      SCHEDULED_POST_WORKFLOW_ID,
      async ({ inputValues, organizationId, workflowError }) => {
        const request = this.readRequest(inputValues);
        if (request.organizationId !== organizationId) {
          throw new Error(
            `Scheduled publish ${request.postId} does not belong to its tenant`,
          );
        }
        await this.failRequest(request, workflowError);
      },
    );
  }

  private async claim(
    action: SystemWorkflowActionRequest,
  ): Promise<ScheduledPostClaim> {
    const request = this.readRequest(action.input);
    const post = await this.requireEligiblePost(request);
    const { approvalId, operationId, versionPinId } =
      this.requireApprovalIdentity(request);
    let executionStartedAt: string | null = null;

    try {
      await this.executionGuard.assertAgentPublishingScope(post);
      const approvalStatus = this.readApprovalStatus(post);
      if (
        approvalStatus !== PublishApprovalStatus.QUEUED &&
        approvalStatus !== PublishApprovalStatus.EXECUTING &&
        approvalStatus !== PublishApprovalStatus.PUBLISHED
      ) {
        await this.publishApprovalsService.markQueued(
          approvalId,
          request.organizationId,
          request.userId,
        );
      }
      const claim = await this.publishApprovalsService.claimForExecution({
        approvalId,
        operationId,
        organizationId: request.organizationId,
        postId: request.postId,
        versionPinId,
      });
      executionStartedAt = claim.executionStartedAt;
      if (!claim.isAlreadyPublished) {
        if (!executionStartedAt) {
          throw new Error('Publish execution claim did not return a lease.');
        }
        await this.executionGuard.assertPublishVersionPin(post, versionPinId);
        // The runner links the post to this execution only after the whole
        // graph returns, but delivery guards its PUBLISHED write with this
        // execution id: link it while this run holds the approval lease.
        await this.prisma.post.updateMany({
          data: { workflowExecutionId: action.provenance.executionId },
          where: {
            id: request.postId,
            isDeleted: false,
            organizationId: request.organizationId,
          },
        });
      }
      return {
        executionStartedAt,
        isAlreadyPublished: claim.isAlreadyPublished,
        publishedResult: this.toPublishedResult(post),
      };
    } catch (error: unknown) {
      if (executionStartedAt) {
        await this.releaseRejectedClaim(request, executionStartedAt, error);
      }
      throw error;
    }
  }

  private async finalize(
    action: SystemWorkflowActionRequest,
  ): Promise<PublishResult> {
    const request = this.readRequest(action.input);
    const claim = this.readClaim(action.input.claim);
    const result = this.readPublishResult(action.input.delivery);
    const post = await this.requirePost(request);

    if (claim.isAlreadyPublished) {
      await this.repeatScheduler.materializeRecurrence(post);
      const settled = await this.settleUnconfirmedPublishedApproval(
        post,
        this.requiredString(request.approvalId, 'approvalId'),
        request.source,
        action.provenance.executionId,
      );
      return settled ?? result;
    }
    if (!claim.executionStartedAt) {
      throw new Error('Scheduled publish finalization requires a claim lease.');
    }
    await this.publishApprovalsService.completeExecution({
      approvalId: this.requiredString(request.approvalId, 'approvalId'),
      ...(result.error ? { error: result.error } : {}),
      executionStartedAt: claim.executionStartedAt,
      isSuccessful: result.success,
      operationId: this.requiredString(request.operationId, 'operationId'),
      organizationId: request.organizationId,
      versionPinId: this.requiredString(request.versionPinId, 'versionPinId'),
    });
    if (result.success) await this.bindLearningPublication(request);

    const finalization = await this.prisma.postPublishFinalization.findUnique({
      where: {
        organizationId_postId: {
          organizationId: request.organizationId,
          postId: request.postId,
        },
      },
      select: { id: true },
    });
    if (finalization) {
      await this.processPendingPublishedFinalization(post);
    } else {
      await this.finalizePublishedPost(
        post,
        result,
        'ScheduledPostWorkflowService.finalize',
      );
    }
    return result;
  }

  /**
   * The approval is PUBLISHED, yet the post is still due. With a provider id it
   * waits for its status check, which the sweep leaves alone. Without one,
   * nothing proves it reached the network and no other run will ever move it,
   * so it is closed as failed with a message the owner can act on rather than
   * claimed again every minute (#10385).
   */
  private async settleUnconfirmedPublishedApproval(
    post: PostEntity,
    approvalId: string,
    source: ScheduledPostWorkflowInput['source'],
    workflowExecutionId: string,
  ): Promise<PublishResult | undefined> {
    const state = post.targetExecutionState;
    const isDue =
      state === TargetExecutionState.SCHEDULED ||
      state === TargetExecutionState.PUBLISHING;
    // A post rescheduled since this run claimed carries another approval,
    // which this run does not own.
    if (
      !isDue ||
      readPostString(post, ['externalId']) ||
      post.publishApproval?.id !== approvalId
    ) {
      return undefined;
    }
    // The provider may have accepted the publish while the post never took
    // its result. Apply that recorded result before anything is failed.
    const accepted = await this.deliveryService.persistRecordedAcceptedPublish(
      post,
      source,
      workflowExecutionId,
    );
    if (accepted) return accepted;

    this.logger.warn('Closing a due post whose approval is already published', {
      postId: post.id,
    });
    const settled = await this.deliveryService.failTerminalValidation(
      post,
      new Error(SCHEDULED_POST_UNSETTLED_APPROVAL_MESSAGE),
    );
    if (settled.executionState === TargetExecutionState.PUBLISHING) {
      // An earlier provider attempt for this post is still unconfirmed or in
      // flight, so the post stays PUBLISHING and this run cannot verify it.
      await deferKeptUnsettledApproval(
        this.prisma,
        this.postFailureService,
        post,
      );
    }
    return settled;
  }

  /**
   * Runs the side effects owed to a post that has reached a terminal,
   * publicly-visible PUBLISHED state: the "published" activity that drives
   * the streak feed, and scheduling the next recurrence.
   *
   * Safe to call from both the synchronous publish path (`finalize()` above)
   * and asynchronous confirmation paths, such as the TikTok status cron
   * transitioning a post out of PUBLISHING once TikTok reports it live.
   * The synchronous path uses deterministic activity and recurrence identities.
   * Asynchronous confirmation additionally persists a transactional outbox row
   * and retries each incomplete finalization stage.
   */
  async finalizePublishedPost(
    post: PostEntity,
    result: PublishResult,
    source: string,
  ): Promise<void> {
    if (
      !result.success ||
      result.executionState !== TargetExecutionState.PUBLISHED ||
      result.isProviderDraft
    ) {
      return;
    }
    await this.ensurePublishedActivity(post, result);
    await this.repeatScheduler.scheduleNextRepeat(post, source, {
      rethrowFailures: true,
    });
  }

  async processPendingPublishedFinalization(
    post: PostEntity,
  ): Promise<boolean> {
    const organizationId = readPostString(post, ['organizationId']);
    if (!organizationId) {
      throw new Error('Published finalization requires an organization.');
    }
    const finalization = await this.prisma.postPublishFinalization.findUnique({
      where: {
        organizationId_postId: {
          organizationId,
          postId: post.id.toString(),
        },
      },
      select: {
        activityCompletedAt: true,
        completedAt: true,
        id: true,
        recurrenceCompletedAt: true,
        result: true,
        source: true,
      },
    });
    if (!finalization || finalization.completedAt) {
      return false;
    }

    try {
      const result = this.readPublishResult(finalization.result);
      if (!finalization.activityCompletedAt) {
        await this.ensurePublishedActivity(post, result);
        await this.prisma.postPublishFinalization.updateMany({
          data: {
            activityCompletedAt: new Date(),
            lastError: Prisma.JsonNull,
          },
          where: {
            activityCompletedAt: null,
            id: finalization.id,
            organizationId,
          },
        });
      }
      if (!finalization.recurrenceCompletedAt) {
        await this.repeatScheduler.scheduleNextRepeat(
          post,
          finalization.source,
          {
            rethrowFailures: true,
          },
        );
        await this.prisma.postPublishFinalization.updateMany({
          data: {
            lastError: Prisma.JsonNull,
            recurrenceCompletedAt: new Date(),
          },
          where: {
            id: finalization.id,
            organizationId,
            recurrenceCompletedAt: null,
          },
        });
      }
      await this.prisma.postPublishFinalization.updateMany({
        data: { completedAt: new Date(), lastError: Prisma.JsonNull },
        where: { completedAt: null, id: finalization.id, organizationId },
      });
      return true;
    } catch (error: unknown) {
      await this.prisma.postPublishFinalization.updateMany({
        data: {
          attempts: { increment: 1 },
          lastError: {
            message: getErrorMessage(error, {
              fallback: () => 'Published finalization failed',
            }),
          },
        },
        where: { id: finalization.id, organizationId },
      });
      throw error;
    }
  }

  private async ensurePublishedActivity(
    post: PostEntity,
    result: PublishResult,
  ): Promise<void> {
    try {
      // The deterministic id makes a replayed finalization a no-op.
      await this.activityRecorder.record({
        brandId: readPostString(post, ['brandId']) ?? null,
        entityId: post.id,
        entityModel: ActivityEntityModel.POST,
        id: `post-published:${post.id}`,
        key: ActivityKey.POST_PUBLISHED,
        organizationId: readPostString(post, ['organizationId']) ?? null,
        source: ActivitySource.POST,
        userId: readPostString(post, ['userId']) ?? null,
        value: `Published to ${result.platform}: ${result.url}`,
      });
    } catch (error: unknown) {
      if (!this.isUniqueConflict(error)) {
        throw error;
      }
    }
    await this.notifyOperatorOfPublish(post, result);
  }

  /**
   * The operator's #posts card for a confirmed publish. Every publish path
   * ends here (scheduler, MCP and web schedules, TikTok and YouTube status
   * sweeps), so the card cannot depend on how the post was created. The
   * deduplication key makes a replayed finalization send it once. Best effort:
   * a failed card must never block the recurrence that follows.
   */
  private async notifyOperatorOfPublish(
    post: PostEntity,
    result: PublishResult,
  ): Promise<void> {
    const postId = post.id.toString();
    try {
      const organizationId = readPostString(post, ['organizationId']);
      const brandId = readPostString(post, ['brandId']);
      const credentialId = readPostString(post, ['credentialId']);
      const [brand, organization, credential, imageUrl] = await Promise.all([
        organizationId && brandId
          ? this.prisma.brand.findFirst({
              select: { label: true },
              where: scopedWhere(organizationId, { id: brandId }),
            })
          : null,
        organizationId
          ? this.prisma.organization.findFirst({
              select: { label: true },
              where: { id: organizationId, isDeleted: false },
            })
          : null,
        organizationId && credentialId
          ? this.prisma.credential.findFirst({
              select: { externalHandle: true, username: true },
              where: scopedWhere(organizationId, { id: credentialId }),
            })
          : null,
        organizationId
          ? this.publishedMediaPreviewUrl(post, organizationId)
          : undefined,
      ]);
      await this.activityRecorder.dispatch({
        deduplicationKey: `message.post-published/${postId}`,
        messages: [
          {
            destination: null,
            message: {
              action: 'post_published',
              payload: {
                accountHandle: formatAccountHandle(
                  credential?.externalHandle ?? credential?.username,
                ),
                brandLabel: brand?.label,
                // The stored description is HTML; the card shows plain text.
                caption:
                  htmlToText(readPostString(post, ['description'])) ||
                  undefined,
                imageUrl,
                organizationLabel: organization?.label,
                platform: result.platform,
                postId,
                url: result.url || undefined,
              },
              type: 'discord',
            },
          },
        ],
        organizationId: organizationId ?? null,
        source: { id: postId, type: 'post' },
        topic: 'operator.alerts',
      });
    } catch (error: unknown) {
      this.logger.error(
        `${ScheduledPostWorkflowService.name} operator post card failed`,
        {
          error: getErrorMessage(error),
          postId,
        },
      );
      Sentry.captureException(error, { extra: { postId } });
    }
  }

  /**
   * A link Discord can load for what the post put out: the first image, or the
   * cover of the first video. Library media sits behind short-lived signed
   * grants, so the card carries the same stable preview link the recap email
   * uses. Best effort: a post without media, or a lookup that fails, still
   * gets its card, only without a picture.
   */
  private async publishedMediaPreviewUrl(
    post: PostEntity,
    organizationId: string,
  ): Promise<string | undefined> {
    try {
      // `PostIngredient` has no `isDeleted` column, so the soft delete is asked
      // of the ingredients the post links to, and only media a card can show.
      const links = await this.prisma.postIngredient.findMany({
        orderBy: { position: 'asc' },
        select: { ingredientId: true },
        take: LINKED_MEDIA_LOOKUP_LIMIT,
        where: { organizationId, postId: post.id },
      });
      const linked = links.length
        ? await this.prisma.ingredient.findMany({
            select: { category: true, id: true },
            where: scopedWhere(organizationId, {
              category: {
                in: [IngredientCategory.IMAGE, IngredientCategory.VIDEO],
              },
              id: { in: links.map((link) => link.ingredientId) },
            }),
          })
        : [];
      const firstLinked = links
        .map((link) => linked.find((row) => row.id === link.ingredientId))
        .find((row) => row !== undefined);
      const entityIngredientId = readPostString(post, ['entityIngredientId']);
      const ingredient =
        firstLinked ??
        (entityIngredientId
          ? await this.prisma.ingredient.findFirst({
              select: { category: true, id: true },
              where: scopedWhere(organizationId, { id: entityIngredientId }),
            })
          : null);
      return (
        (ingredient &&
          this.emailMediaUrls.previewUrl(ingredient, organizationId)) ||
        undefined
      );
    } catch (error: unknown) {
      this.logger.warn(
        `${ScheduledPostWorkflowService.name} operator post card image skipped`,
        { error: getErrorMessage(error), postId: post.id.toString() },
      );
      return undefined;
    }
  }

  private isUniqueConflict(error: unknown): boolean {
    return (
      error !== null &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'P2002'
    );
  }

  private async fail(
    action: SystemWorkflowActionRequest,
  ): Promise<PublishResult | { reason: 'not_eligible'; skipped: true }> {
    return this.failRequest(
      this.readRequest(action.input),
      typeof action.input.workflowError === 'string'
        ? action.input.workflowError
        : UNKNOWN_FAILURE_REASON,
    );
  }

  /**
   * Fails the post this run owns. Also the last resort when the publish and
   * failure graphs both failed (#6655), so it relies only on the request.
   */
  private async failRequest(
    request: ScheduledPostWorkflowInput,
    workflowError: string,
  ): Promise<PublishResult | { reason: 'not_eligible'; skipped: true }> {
    const post = await this.discoveryService.findEligiblePost(request);
    if (!post) {
      return { reason: 'not_eligible', skipped: true };
    }
    // A run whose approval was superseded (e.g. by Publish Now), approved again
    // for a new operation or already published must not fail the post another
    // run owns.
    // Refusing a disconnected account clears the approval, so that run finds a
    // post without one and is the only place that still knows the reason.
    const reason = toWorkflowFailureReason(workflowError);
    const isClearedByDisconnect =
      !post.publishApproval &&
      reason === PUBLISH_DESTINATION_DISCONNECTED_MESSAGE;
    if (
      !isClearedByDisconnect &&
      (post.publishApproval?.id !== request.approvalId ||
        post.publishApproval?.operationId !== request.operationId ||
        post.publishApproval?.status === PublishApprovalStatus.PUBLISHED)
    ) {
      this.logger.warn('Skipped failing a post owned by another approval', {
        activeApprovalId: post.publishApproval?.id ?? null,
        activeApprovalStatus: post.publishApproval?.status ?? null,
        failedApprovalId: request.approvalId ?? null,
        postId: request.postId,
      });
      return { reason: 'not_eligible', skipped: true };
    }
    if (reason === BRAND_POLICY_CHECK_UNAVAILABLE_MESSAGE) {
      return retryPolicyCheck(
        {
          delivery: this.deliveryService,
          failures: this.postFailureService,
          logger: this.logger,
          prisma: this.prisma,
        },
        post,
        new Error(reason),
      );
    }
    return this.deliveryService.failTerminalValidation(
      post,
      new Error(isDatabaseClientText(reason) ? UNKNOWN_FAILURE_REASON : reason),
    );
  }

  /**
   * The approval completes after the publish transition, so learning binds
   * here once it is PUBLISHED. Learning never fails a publish finalization.
   */
  private async bindLearningPublication(
    request: ScheduledPostWorkflowInput,
  ): Promise<void> {
    try {
      await bindLearningPublicationV1(
        this.prisma,
        request.organizationId,
        request.postId,
      );
    } catch (error: unknown) {
      this.logger.warn('Learning publication binding skipped', {
        error: error instanceof Error ? error.name : 'unknown',
        postId: request.postId,
      });
    }
  }

  private async releaseRejectedClaim(
    request: ScheduledPostWorkflowInput,
    executionStartedAt: string,
    error: unknown,
  ): Promise<void> {
    try {
      await this.publishApprovalsService.completeExecution({
        approvalId: this.requiredString(request.approvalId, 'approvalId'),
        error: getErrorMessage(error, {
          fallback: () => 'Publish claim failed',
          messageSource: 'error-instance',
        }),
        executionStartedAt,
        isSuccessful: false,
        operationId: this.requiredString(request.operationId, 'operationId'),
        organizationId: request.organizationId,
        versionPinId: this.requiredString(request.versionPinId, 'versionPinId'),
      });
    } catch (completionError: unknown) {
      this.logger.error('Failed to release rejected publish claim', {
        approvalId: request.approvalId,
        error: getErrorMessage(completionError, {
          fallback: () => 'Unknown publish completion error',
          messageSource: 'error-instance',
        }),
        postId: request.postId,
      });
    }
  }

  private async requireEligiblePost(
    request: ScheduledPostWorkflowInput,
  ): Promise<PostEntity> {
    const post = await this.discoveryService.findEligiblePost(request);
    if (!post) {
      throw new Error(`Scheduled post ${request.postId} is not eligible`);
    }
    return post;
  }

  private async requirePost(
    request: ScheduledPostWorkflowInput,
  ): Promise<PostEntity> {
    const post = await this.discoveryService.findPost(request);
    if (!post) {
      throw new Error(`Scheduled post ${request.postId} was not found`);
    }
    return post;
  }

  private readRequest(
    input: Record<string, unknown>,
  ): ScheduledPostWorkflowInput {
    const source = this.readRecord(input.request);
    const record = Object.keys(source).length > 0 ? source : input;
    const rawSource = this.requiredString(record.source, 'source');
    if (!isScheduledPostWorkflowSource(rawSource)) {
      throw new Error(`Scheduled publish received invalid source ${rawSource}`);
    }
    return {
      ...(typeof record.approvalId === 'string'
        ? { approvalId: record.approvalId }
        : {}),
      ...(typeof record.operationId === 'string'
        ? { operationId: record.operationId }
        : {}),
      organizationId: this.requiredString(
        record.organizationId,
        'organizationId',
      ),
      postId: this.requiredString(record.postId, 'postId'),
      source: rawSource,
      ...(typeof record.userId === 'string' ? { userId: record.userId } : {}),
      ...(typeof record.versionPinId === 'string'
        ? { versionPinId: record.versionPinId }
        : {}),
    };
  }

  private readClaim(value: unknown): ScheduledPostClaim {
    const claim = this.readRecord(value);
    return {
      executionStartedAt:
        typeof claim.executionStartedAt === 'string'
          ? claim.executionStartedAt
          : null,
      isAlreadyPublished: claim.isAlreadyPublished === true,
      publishedResult: this.readPublishResult(claim.publishedResult),
    };
  }

  private readPublishResult(value: unknown): PublishResult {
    const result = this.readRecord(value);
    const executionState = Object.values(TargetExecutionState).includes(
      result.executionState as TargetExecutionState,
    )
      ? (result.executionState as TargetExecutionState)
      : TargetExecutionState.FAILED;

    return {
      ...(typeof result.error === 'string' ? { error: result.error } : {}),
      executionState,
      externalId:
        typeof result.externalId === 'string' ? result.externalId : null,
      ...(result.isProviderDraft === true ? { isProviderDraft: true } : {}),
      platform: typeof result.platform === 'string' ? result.platform : '',
      success: result.success === true,
      url: typeof result.url === 'string' ? result.url : '',
    };
  }

  private readApprovalStatus(post: PostEntity): string {
    return String(post.publishApproval?.status ?? '');
  }

  private toPublishedResult(post: PostEntity): PublishResult {
    return {
      executionState: TargetExecutionState.PUBLISHED,
      externalId: readPostString(post, ['externalId']) ?? null,
      platform: post.platform ?? '',
      success: true,
      url: readPostString(post, ['url']) ?? '',
    };
  }

  private readRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  // #3839 fail-closed contract: a publish job without all three identity fields
  // can never be reconciled against an approved version, so it is refused with
  // the documented wording rather than a generic missing-field error.
  private requireApprovalIdentity(request: ScheduledPostWorkflowInput): {
    approvalId: string;
    operationId: string;
    versionPinId: string;
  } {
    const { approvalId, operationId, versionPinId } = request;
    if (
      !this.isNonEmptyString(approvalId) ||
      !this.isNonEmptyString(operationId) ||
      !this.isNonEmptyString(versionPinId)
    ) {
      throw new Error(
        'Publish execution requires an explicit version-bound approval identity.',
      );
    }
    return { approvalId, operationId, versionPinId };
  }

  private isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
  }

  private requiredString(value: unknown, field: string): string {
    if (!this.isNonEmptyString(value)) {
      throw new Error(`Scheduled publish requires ${field}`);
    }
    return value;
  }
}
