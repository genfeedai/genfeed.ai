import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { PostGroupsQueryDto } from '@api/collections/post-groups/dto/post-groups-query.dto';
import type { SchedulerPostGroup } from '@api/collections/post-groups/services/post-group.types';
import { getActionableRelease } from '@api/collections/post-groups/services/post-group-actionable-release.util';
import {
  approveScheduledReleaseTargets,
  enqueueReleaseTargets,
  invalidateReleaseApprovals,
} from '@api/collections/post-groups/services/post-group-approvals.util';
import { assertReleaseLinksNotRepeated } from '@api/collections/post-groups/services/post-group-attachment-links.util';
import {
  changesReleaseDelivery,
  classifyReleaseEdit,
  publishingCapabilityForReleaseStatus,
} from '@api/collections/post-groups/services/post-group-caption-edit.util';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { PostGroupIdempotencyService } from '@api/collections/post-groups/services/post-group-idempotency.service';
import { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import { PostGroupReadinessService } from '@api/collections/post-groups/services/post-group-readiness.service';
import {
  bindPostToRelease,
  buildReleaseMedia,
  ensureInstagramPlacement,
  findBoundGroupId,
  ReleaseBindingLostError,
} from '@api/collections/post-groups/services/post-group-release-binding.util';
import { withMediaKinds } from '@api/collections/post-groups/services/post-group-release-media.util';
import {
  assertTargetsAvailable,
  deriveReleaseTitle,
} from '@api/collections/post-groups/services/post-group-release-projection.util';
import {
  approvalFailureReason,
  trackStatus,
} from '@api/collections/post-groups/services/post-group-release-transition.util';
import {
  assertFailedRescheduleSafe,
  assertNoOpenApproval,
  assertNotAwaitingReview,
  isFailedReschedule,
  readApprovalState,
} from '@api/collections/post-groups/services/post-group-schedule-lock.util';
import {
  applyReleaseTargetUpdates,
  GROUP_ACTION_STATES,
  type PostGroupTargetOperationDependencies,
  rescheduleFailedTarget,
  resolvePublishNowReleaseId,
  schedulePostGroupTarget,
  updatePostGroupTarget,
} from '@api/collections/post-groups/services/post-group-target.operations';
import {
  InvalidChannelTargetScheduleException,
  toChannelTargetError,
} from '@api/collections/posts/services/channel-target-schedule-validation.util';
import {
  flattenPostIngredients,
  orderedPostIngredientLinks,
} from '@api/collections/posts/services/post-ingredient-links.util';
import {
  reportScheduleRefusals,
  scheduleRefusalError,
} from '@api/collections/posts/services/post-schedule-refusal.util';
import type { ScheduledPostWorkflowSource } from '@api/collections/posts/services/scheduled-post-workflow-definition';
import { ScheduledPostWorkflowQueueService } from '@api/collections/posts/services/scheduled-post-workflow-queue.service';
import { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  type ApiKeyPublishingContext,
  assertApiKeyPublishingScope,
} from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import {
  canTransitionPostLifecycle,
  PostLifecycleService,
  scopedWhere,
} from '@api/index';
import type { RecordingCommit } from '@api/services/activity-recording/activity-recording.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  CredentialPlatform,
  ReleaseStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { validateChannelTargetSettings } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import type { ScheduleRecoveryFrom } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type {
  IReleaseGroup,
  PostGroupCreateProvenance,
} from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class PostGroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly scheduledPostWorkflowQueue: ScheduledPostWorkflowQueueService,
    private readonly postLifecycleService: PostLifecycleService,
    private readonly publishApprovalsService: PublishApprovalsService,
    private readonly persistenceService: PostGroupPersistenceService,
    private readonly contractService: PostGroupContractService,
    private readonly readinessService: PostGroupReadinessService,
    private readonly idempotency: PostGroupIdempotencyService,
  ) {}

  async create(
    organizationId: string,
    userId: string,
    body: unknown,
    headerIdempotencyKey?: string,
    provenance?: PostGroupCreateProvenance,
    apiKeyContext?: ApiKeyPublishingContext,
  ): Promise<IReleaseGroup> {
    const input = this.contractService.parseCreateInput(
      body,
      headerIdempotencyKey,
    );

    const { group, replayed } = await this.idempotency.run(
      organizationId,
      input.idempotencyKey,
      async (idempotencyKey) => {
        // Publishing a past post again copies it as it went out.
        if (provenance?.source !== 'calendar-republish') {
          assertReleaseLinksNotRepeated(input);
        }
        const status = this.contractService.resolveCreateStatus(input);
        assertApiKeyPublishingScope(
          apiKeyContext ?? {},
          status === ReleaseStatus.DRAFT ? 'draft' : 'schedule',
        );
        const scheduledAt = this.contractService.toDate(input.scheduledDate);
        return this.prisma.$transaction((tx) =>
          this.persistenceService.createPostGroup(tx, {
            input: { ...input, idempotencyKey },
            organizationId,
            provenance,
            scheduledAt,
            status,
            userId,
          }),
        );
      },
    );

    if (replayed) {
      assertApiKeyPublishingScope(
        apiKeyContext ?? {},
        publishingCapabilityForReleaseStatus(group.status),
      );
    } else {
      this.logger.debug('Created scheduler post group', {
        groupId: group.id,
        organizationId,
        targetCount: group.targets?.length ?? 0,
      });
    }

    if (group.status === ReleaseStatus.SCHEDULED) {
      await this.approveReleaseTargets(group, userId, 'scheduled');
    }
    return group;
  }

  async getOne(
    organizationId: string,
    groupId: string,
  ): Promise<IReleaseGroup> {
    const group = await this.persistenceService.getGroupOrThrow(
      this.prisma,
      organizationId,
      groupId,
    );
    const targets = await this.persistenceService.getTargets(
      this.prisma,
      organizationId,
      group.id,
    );
    const analyticsByTarget =
      await this.persistenceService.getLatestTargetAnalytics(
        this.prisma,
        organizationId,
        targets,
      );
    return this.contractService.toReleaseGroup(
      group,
      targets,
      analyticsByTarget,
    );
  }

  list(organizationId: string, query: PostGroupsQueryDto) {
    return this.persistenceService.listReleaseGroups({
      ...(query.brandId ? { brandId: query.brandId } : {}),
      ...(query.campaignId ? { campaignId: query.campaignId } : {}),
      ...(query.contentType?.length ? { categories: query.contentType } : {}),
      ...(query.credentialId?.length
        ? { credentialIds: query.credentialId }
        : {}),
      ...(query.endDate ? { endDate: new Date(query.endDate) } : {}),
      ...(query.executionState?.length
        ? { executionStates: query.executionState }
        : {}),
      ...(query.limit ? { limit: query.limit } : {}),
      organizationId,
      ...(query.page ? { page: query.page } : {}),
      ...(query.platform?.length ? { platforms: query.platform } : {}),
      ...(query.publicationState
        ? { publicationState: query.publicationState }
        : {}),
      ...(query.search?.trim() ? { search: query.search.trim() } : {}),
      ...(query.sort ? { sort: query.sort } : {}),
      ...(query.source?.length ? { sources: query.source } : {}),
      ...(query.startDate ? { startDate: new Date(query.startDate) } : {}),
      ...(query.status?.length ? { statuses: query.status } : {}),
    });
  }

  async scheduleTarget(
    organizationId: string,
    userId: string,
    groupId: string,
    targetId: string,
    scheduledAt: string,
    provenance?: PostGroupCreateProvenance,
  ): Promise<IReleaseGroup> {
    return this.scheduleTargetAt(
      organizationId,
      userId,
      groupId,
      targetId,
      this.contractService.parseFutureScheduleDate(scheduledAt),
      provenance,
    );
  }

  /** The server stamps publish-now. A previous date is only a replay guard. */
  async publishTargetNow(
    organizationId: string,
    userId: string,
    groupId: string,
    targetId: string,
    provenance?: PostGroupCreateProvenance,
    recoveryFrom?: ScheduleRecoveryFrom,
  ): Promise<IReleaseGroup> {
    return this.scheduleTargetAt(
      organizationId,
      userId,
      groupId,
      targetId,
      new Date(),
      provenance,
      'publish_now',
      recoveryFrom,
    );
  }

  async publishTargetViaTikTokApp(
    organizationId: string,
    userId: string,
    groupId: string,
    targetId: string,
    provenance?: PostGroupCreateProvenance,
  ): Promise<IReleaseGroup> {
    return this.scheduleTargetAt(
      organizationId,
      userId,
      groupId,
      targetId,
      new Date(),
      provenance,
      'tiktok_app',
    );
  }

  private async scheduleTargetAt(
    organizationId: string,
    userId: string,
    groupId: string,
    targetId: string,
    scheduledDate: Date,
    provenance?: PostGroupCreateProvenance,
    workflowSource: ScheduledPostWorkflowSource = 'publish_now',
    recoveryFrom?: ScheduleRecoveryFrom,
  ): Promise<IReleaseGroup> {
    return schedulePostGroupTarget(
      {
        groupId,
        organizationId,
        provenance,
        recoveryFrom,
        scheduledDate,
        targetId,
        userId,
        workflowSource,
      },
      this.targetOperationDependencies(),
    );
  }

  /**
   * Desk posts created through `/posts` are not always release targets.
   * Bind the existing root post to a draft PostGroup so Schedule / Publish now
   * can reuse `scheduleTarget` / `publishNow` without inventing a second post.
   */
  async ensureReleaseForPost(
    organizationId: string,
    userId: string,
    postId: string,
  ): Promise<IReleaseGroup> {
    if (!postId) {
      throw new BadRequestException('postId is required.');
    }

    const row = await this.prisma.post.findFirst({
      include: {
        ingredientLinks: orderedPostIngredientLinks({ select: { id: true } }),
      },
      where: scopedWhere(organizationId, { id: postId }),
    });
    const post = row ? flattenPostIngredients(row) : null;
    if (!post) {
      throw new NotFoundException('Post', postId);
    }
    assertPlatformAvailable(post.platform);
    if (post.parentId) {
      throw new BadRequestException(
        'Schedule the thread root. Replies cannot be scheduled as their own release.',
      );
    }
    await ensureInstagramPlacement(this.prisma, organizationId, post);
    if (post.groupId) {
      const existing = await this.prisma.postGroup.findFirst({
        where: scopedWhere(organizationId, { id: post.groupId }),
        select: { id: true },
      });
      if (existing) {
        return this.persistenceService.hydrateWithDerivedStatus(
          this.prisma,
          organizationId,
          existing.id,
        );
      }
    }

    try {
      const groupId = await this.prisma.$transaction(async (tx) => {
        const group = await tx.postGroup.create({
          data: {
            attachments: this.contractService.toJson([]),
            baseContent: post.description,
            brandId: post.brandId,
            media: this.contractService.toJson(buildReleaseMedia(post)),
            organizationId,
            ownerId: userId,
            status: ReleaseStatus.DRAFT,
            statusTransitions: this.contractService.toJson([
              this.contractService.buildTransition(
                null,
                ReleaseStatus.DRAFT,
                userId,
              ),
            ]),
            timezone: post.timezone || 'UTC',
            title: deriveReleaseTitle(post.label, post.description),
          },
        });
        await bindPostToRelease(tx, organizationId, post, group.id);
        return group.id;
      });
      return this.persistenceService.hydrateWithDerivedStatus(
        this.prisma,
        organizationId,
        groupId,
      );
    } catch (error) {
      if (!(error instanceof ReleaseBindingLostError)) {
        throw error;
      }
      return this.persistenceService.hydrateWithDerivedStatus(
        this.prisma,
        organizationId,
        await findBoundGroupId(this.prisma, organizationId, postId),
      );
    }
  }

  async update(
    organizationId: string,
    userId: string,
    groupId: string,
    body: unknown,
    apiKeyContext?: ApiKeyPublishingContext,
  ): Promise<IReleaseGroup> {
    let input = this.contractService.parseUpdateInput(body);
    // A text-only edit of a release that is already out sends nothing: it fixes
    // the stored record, so it needs no publish scope and no re-approval.
    let isPublishedCaptionEdit = false;

    const release = await this.prisma.$transaction(async (tx) => {
      const existing = await this.persistenceService.getGroupOrThrow(
        tx,
        organizationId,
        groupId,
      );
      input = await withMediaKinds(tx, organizationId, input, { groupId });
      const nextBrandId = input.brandId ?? existing.brandId;
      const nextCampaignId =
        input.campaignId === undefined ? existing.campaignId : input.campaignId;
      const changesCampaignScope =
        input.campaignId !== undefined ||
        (input.brandId !== undefined && existing.campaignId !== null);
      if (nextCampaignId && changesCampaignScope) {
        await this.persistenceService.assertCampaignScope(
          tx,
          organizationId,
          nextCampaignId,
          nextBrandId,
        );
      }
      const currentTargets = await this.persistenceService.getTargets(
        tx,
        organizationId,
        existing.id,
      );
      assertTargetsAvailable(currentTargets);
      const currentStatus = this.contractService.deriveReleaseStatus(
        existing.id,
        currentTargets.map((target) => target.targetExecutionState),
      );
      const edit = classifyReleaseEdit(input, currentStatus, currentTargets);
      isPublishedCaptionEdit = edit.isPublishedCaptionEdit;
      assertApiKeyPublishingScope(apiKeyContext ?? {}, edit.capability);
      await assertNotAwaitingReview(tx, organizationId, input, currentTargets);
      const group = (await tx.postGroup.update({
        data: {
          ...(input.attachments !== undefined && {
            attachments: this.contractService.toJson(input.attachments),
          }),
          ...(input.baseContent !== undefined && {
            baseContent: input.baseContent,
          }),
          ...(input.brandId !== undefined && { brandId: input.brandId }),
          ...(input.campaignId !== undefined && {
            campaignId: input.campaignId,
          }),
          ...(input.media !== undefined && {
            media: this.contractService.toJson(input.media),
          }),
          ...(input.recurrence !== undefined && {
            recurrence: input.recurrence
              ? this.contractService.toJson(input.recurrence)
              : Prisma.JsonNull,
          }),
          ...(input.scheduledDate !== undefined && {
            scheduledAt: this.contractService.toDate(input.scheduledDate),
          }),
          ...(input.timezone !== undefined && { timezone: input.timezone }),
          ...(input.title !== undefined && { title: input.title }),
        },
        where: scopedWhere(organizationId, { id: existing.id }),
      })) as SchedulerPostGroup;

      // Campaign membership belongs to the whole release, including targets
      // that already published, so it is not gated on lifecycle state.
      if (input.campaignId !== undefined) {
        await tx.post.updateMany({
          data: { campaignId: input.campaignId },
          where: scopedWhere(organizationId, { groupId: existing.id }),
        });
      }

      const ops = this.targetOperationDependencies();
      for (const target of currentTargets) {
        if (isFailedReschedule(target, input)) {
          await rescheduleFailedTarget(tx, ops, group, target, userId, input);
        }
      }
      await applyReleaseTargetUpdates(
        tx,
        {
          currentTargets,
          groupId: existing.id,
          input,
          isPublishedCaptionEdit: edit.isPublishedCaptionEdit,
          organizationId,
          userId,
        },
        ops,
      );

      const targets = await this.persistenceService.getTargets(
        tx,
        organizationId,
        existing.id,
      );
      const analyticsByTarget =
        await this.persistenceService.getLatestTargetAnalytics(
          tx,
          organizationId,
          targets,
        );
      return this.contractService.toReleaseGroup(
        group,
        targets,
        analyticsByTarget,
      );
    });
    if (!isPublishedCaptionEdit && changesReleaseDelivery(input)) {
      await invalidateReleaseApprovals(
        this.publishApprovalsService,
        release,
        userId,
        'Release content, brand, destinations, or protected schedule intent changed.',
      );
      await this.approveReleaseTargets(release, userId, 'scheduled');
    }
    return release;
  }

  /**
   * Publish again at `scheduledDate` through the existing release contract.
   * Live posts clone a new scheduled occurrence; unpublished queued items
   * reschedule in place. Neither path edits a live provider post.
   */
  async republishAt(
    organizationId: string,
    userId: string,
    groupId: string,
    body: unknown,
    apiKeyContext?: ApiKeyPublishingContext,
  ): Promise<IReleaseGroup> {
    assertApiKeyPublishingScope(apiKeyContext ?? {}, 'schedule');
    const scheduledDate = this.contractService.readScheduledDate(body);
    this.contractService.parseFutureScheduleDate(scheduledDate);

    const existing = await this.prisma.$transaction((tx) =>
      getActionableRelease(
        this.persistenceService,
        tx,
        organizationId,
        groupId,
      ),
    );

    if (this.contractService.hasPublishedTarget(existing.targets)) {
      for (const target of existing.targets) {
        if (target.targetExecutionState === TargetExecutionState.FAILED) {
          await assertFailedRescheduleSafe(this.prisma, organizationId, target);
        }
      }
      const idempotencyKey = `calendar-republish:${groupId}:${scheduledDate}`;
      return this.create(
        organizationId,
        userId,
        {
          ...this.contractService.buildRepublishCreateInput(
            existing.group,
            existing.targets,
            scheduledDate,
          ),
          idempotencyKey,
        },
        idempotencyKey,
        { source: 'calendar-republish' },
        apiKeyContext,
      );
    }

    return this.update(
      organizationId,
      userId,
      groupId,
      { scheduledDate },
      apiKeyContext,
    );
  }

  async updateTarget(
    organizationId: string,
    userId: string,
    groupId: string,
    targetId: string,
    body: unknown,
    apiKeyContext?: ApiKeyPublishingContext,
  ): Promise<IReleaseGroup> {
    return updatePostGroupTarget(
      {
        apiKeyContext,
        body,
        groupId,
        organizationId,
        targetId,
        userId,
      },
      this.targetOperationDependencies(),
    );
  }

  cancel(
    organizationId: string,
    userId: string,
    groupId: string,
  ): Promise<IReleaseGroup> {
    return this.transitionGroupTargets(
      organizationId,
      userId,
      groupId,
      TargetExecutionState.CANCELLED,
    );
  }

  pause(
    organizationId: string,
    userId: string,
    groupId: string,
  ): Promise<IReleaseGroup> {
    return this.transitionGroupTargets(
      organizationId,
      userId,
      groupId,
      TargetExecutionState.PAUSED,
      [TargetExecutionState.SCHEDULED],
    );
  }

  /**
   * Puts paused targets back on their schedule and approves them. With a
   * `targetId` only that target is resumed and approved: a member who reviewed
   * one post must not approve a held sibling they never saw. Without one, a
   * post with an open approval refuses the resume.
   */
  async resume(
    organizationId: string,
    userId: string,
    groupId: string,
    targetId?: string,
  ): Promise<IReleaseGroup> {
    const targetIds = targetId ? [targetId] : undefined;
    const release = await this.transitionGroupTargets(
      organizationId,
      userId,
      groupId,
      TargetExecutionState.SCHEDULED,
      [TargetExecutionState.PAUSED],
      undefined,
      targetIds,
    );
    await this.approveReleaseTargets(release, userId, 'scheduled', targetIds);
    return release;
  }

  /** Releases created under keys that start with `keyPrefix`, newest first. */
  listByIdempotencyKeyPrefix(
    organizationId: string,
    keyPrefix: string,
  ): Promise<IReleaseGroup[]> {
    return this.persistenceService.listByIdempotencyKeyPrefix(
      organizationId,
      keyPrefix,
    );
  }

  /** How many keys start with `keyPrefix`, deleted releases included. */
  countByIdempotencyKeyPrefix(
    organizationId: string,
    keyPrefix: string,
  ): Promise<number> {
    return this.persistenceService.countByIdempotencyKeyPrefix(
      organizationId,
      keyPrefix,
    );
  }

  async publishNow(
    organizationId: string,
    userId: string,
    groupId: string,
  ): Promise<IReleaseGroup> {
    const releaseId = await resolvePublishNowReleaseId(
      organizationId,
      userId,
      groupId,
      this.targetOperationDependencies(),
    );
    const release = await this.prisma.$transaction(async (tx) => {
      const { group, targets } = await getActionableRelease(
        this.persistenceService,
        tx,
        organizationId,
        releaseId,
      );
      await this.publishApprovalsService.assertMayCloseOpenReview(
        {
          actorUserId: userId,
          organizationId,
          posts: await readApprovalState(
            tx,
            organizationId,
            targets.filter((target) =>
              GROUP_ACTION_STATES.has(target.targetExecutionState),
            ),
          ),
        },
        tx,
      );

      /**
       * Readiness is resolved inside the write transaction, exactly as
       * `scheduleTarget` does, so the verdict and the rows it gates come from
       * one snapshot. Drafts are saved ungated on purpose, so for the agent's
       * immediate-publish path — draft group, then publish-now — this is the
       * only readiness gate the release ever passes through. Only the targets
       * this call transitions are gated: a cancelled or already-published
       * sibling is never queued, so its channel cannot block the rest.
       */
      const readinessByCredential =
        await this.readinessService.resolveForCredentials(
          tx,
          organizationId,
          targets
            .filter((target) =>
              GROUP_ACTION_STATES.has(target.targetExecutionState),
            )
            .map((target) => target.credentialId),
        );

      for (const target of targets) {
        if (!GROUP_ACTION_STATES.has(target.targetExecutionState)) {
          continue;
        }
        const validation = validateChannelTargetSettings({
          caption: this.contractService.readPostCaption(group, target),
          credentialId: target.credentialId,
          media: this.contractService.toValidationMedia(
            this.contractService.asMedia(group.media),
          ),
          platform: target.platform,
          publishMode: 'publish_now',
          settings: this.contractService.asRecord(target.targetSettings),
          visibility: this.contractService.toPostVisibility(target.visibility),
        });

        if (!validation.valid) {
          throw this.contractService.invalidTargetException(
            {
              credentialId: target.credentialId,
              platform: target.platform as CredentialPlatform,
            },
            validation,
          );
        }

        this.readinessService.assertSchedulable(
          {
            credentialId: target.credentialId,
            platform: target.platform,
          },
          readinessByCredential.get(target.credentialId),
        );
      }

      await this.readinessService.assertXPostingAllowed(
        organizationId,
        targets.filter((target) =>
          GROUP_ACTION_STATES.has(target.targetExecutionState),
        ),
        tx,
      );

      const scheduledDate = new Date();
      for (const target of targets) {
        if (!GROUP_ACTION_STATES.has(target.targetExecutionState)) {
          continue;
        }
        await this.postLifecycleService.transition(
          {
            actorId: userId,
            groupId: group.id,
            mutation: { scheduledDate },
            nextState: TargetExecutionState.SCHEDULED,
            organizationId,
            postId: target.id,
            reason: 'Immediate publish queued',
          },
          tx,
        );
      }

      return this.persistenceService.hydrateWithDerivedStatus(
        tx,
        organizationId,
        group.id,
      );
    });

    await this.approveReleaseTargets(release, userId, 'immediate');
    return release;
  }

  private targetOperationDependencies(): PostGroupTargetOperationDependencies {
    return {
      contractService: this.contractService,
      ensureReleaseForPost: (organizationId, userId, postId) =>
        this.ensureReleaseForPost(organizationId, userId, postId),
      enqueueReleaseTargets: (release, userId, targetIds, source) =>
        enqueueReleaseTargets(
          this.prisma,
          this.scheduledPostWorkflowQueue,
          release,
          userId,
          targetIds,
          source,
        ),
      persistenceService: this.persistenceService,
      postLifecycleService: this.postLifecycleService,
      prisma: this.prisma,
      publishApprovalsService: this.publishApprovalsService,
      readinessService: this.readinessService,
      scheduledPostWorkflowQueue: this.scheduledPostWorkflowQueue,
    };
  }

  private async approveReleaseTargets(
    release: IReleaseGroup,
    userId: string,
    mode: 'immediate' | 'scheduled',
    targetIds?: readonly string[],
  ): Promise<void> {
    const { approvedIds, refused } = await approveScheduledReleaseTargets(
      release,
      userId,
      mode,
      this.publishApprovalsService,
      targetIds,
    );
    for (const { targetId, error } of refused) {
      try {
        await this.transitionGroupTargets(
          release.organizationId,
          userId,
          release.id,
          TargetExecutionState.PAUSED,
          [TargetExecutionState.SCHEDULED],
          approvalFailureReason(error),
          [targetId],
          scheduleRefusalError(error),
        );
      } catch (pauseError: unknown) {
        this.logger.error(
          'Could not pause a refused release target',
          pauseError,
          {
            targetId,
            releaseId: release.id,
            organizationId: release.organizationId,
          },
        );
      }
    }
    if (mode === 'immediate') {
      await enqueueReleaseTargets(
        this.prisma,
        this.scheduledPostWorkflowQueue,
        release,
        userId,
        approvedIds,
      );
    }
    reportScheduleRefusals(refused, { release, approvedIds, mode });
  }

  async transitionGroupTargets(
    organizationId: string,
    userId: string,
    groupId: string,
    nextState: TargetExecutionState,
    fromStates: readonly TargetExecutionState[] = Array.from(
      GROUP_ACTION_STATES,
    ) as TargetExecutionState[],
    reason = `Release targets moved to ${nextState}`,
    /** Move only these targets; an id that is not in the release is refused. */
    targetIds?: readonly string[],
    refusal?: ReturnType<typeof scheduleRefusalError>,
  ): Promise<IReleaseGroup> {
    const commits: RecordingCommit[] = [];
    const release = await this.prisma.$transaction(async (tx) => {
      const { group, targets } = await getActionableRelease(
        this.persistenceService,
        tx,
        organizationId,
        groupId,
      );
      const settle = trackStatus(tx, this.contractService, group.id, targets);
      for (const targetId of targetIds ?? []) {
        if (!targets.some((target) => target.id === targetId)) {
          throw new NotFoundException('Post', targetId);
        }
      }
      if (nextState === TargetExecutionState.SCHEDULED && !targetIds) {
        await assertNoOpenApproval(tx, organizationId, targets);
      }
      for (const target of targets) {
        if (targetIds && !targetIds.includes(target.id)) {
          continue;
        }
        if (
          !fromStates.includes(
            target.targetExecutionState as TargetExecutionState,
          )
        ) {
          continue;
        }
        try {
          const result = await this.postLifecycleService.transition(
            {
              actorId: userId,
              ...(refusal
                ? {
                    error: refusal,
                    notifyFailure: true,
                    guard: {
                      priorExecutionStates: [TargetExecutionState.SCHEDULED],
                    },
                  }
                : nextState === TargetExecutionState.SCHEDULED
                  ? { error: null }
                  : {}),
              groupId: group.id,
              nextState,
              organizationId,
              postId: target.id,
              reason,
            },
            tx,
          );
          if (result.kind === 'stale') continue;
          if (result.alertCommit) commits.push(result.alertCommit);
        } catch (error: unknown) {
          // Resuming (or otherwise re-entering SCHEDULED) fans out over every
          // target in the release. One target failing the channel contract
          // (#5193) — a credential that lost media support, a channel that
          // went hidden — must not block its siblings from resuming; fail
          // just that target with the contract reason instead.
          if (
            nextState !== TargetExecutionState.SCHEDULED ||
            !(error instanceof InvalidChannelTargetScheduleException)
          ) {
            throw error;
          }
          this.logger.warn('Release target failed channel validation', {
            error: error.message,
            groupId: group.id,
            organizationId,
            targetId: target.id,
          });
          // FAILED isn't reachable from every state this loop can start from
          // (PAUSED → FAILED is not a legal transition), so fall back to
          // recording the error on the target's current state when FAILED
          // itself isn't reachable — a same-state transition is always legal.
          const currentTargetState =
            target.targetExecutionState as TargetExecutionState;
          const recoveryState = canTransitionPostLifecycle(
            currentTargetState,
            TargetExecutionState.FAILED,
          )
            ? TargetExecutionState.FAILED
            : currentTargetState;
          const failed = await this.postLifecycleService.transition(
            {
              actorId: userId,
              notifyFailure: true,
              error:
                recoveryState === TargetExecutionState.PAUSED
                  ? scheduleRefusalError(error)
                  : toChannelTargetError(error.validation),
              groupId: group.id,
              nextState: recoveryState,
              organizationId,
              postId: target.id,
              reason: 'Channel target failed validation while resuming',
            },
            tx,
          );
          if (failed.kind !== 'stale' && failed.alertCommit)
            commits.push(failed.alertCommit);
        }
      }

      const moved = await this.persistenceService.hydrateWithDerivedStatus(
        tx,
        organizationId,
        group.id,
      );
      return settle(moved, { actorId: userId, reason });
    });
    for (const commit of commits)
      await this.postLifecycleService.afterCommit(commit);
    if (nextState === TargetExecutionState.CANCELLED) {
      await invalidateReleaseApprovals(
        this.publishApprovalsService,
        release,
        userId,
        'The scheduled release was cancelled.',
      );
    }
    return release;
  }
}
