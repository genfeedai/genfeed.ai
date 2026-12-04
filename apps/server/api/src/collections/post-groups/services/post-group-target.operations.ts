import type {
  ManualRetryResolution,
  ResolveManualRetryParams,
  SchedulerPostTarget,
  SchedulerTx,
} from '@api/collections/post-groups/services/post-group.types';
import { reapproveEditedTarget } from '@api/collections/post-groups/services/post-group-approvals.util';
import { syncReleaseAttachmentPosts } from '@api/collections/post-groups/services/post-group-attachment-sync';
import type { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import type { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import type { PostGroupReadinessService } from '@api/collections/post-groups/services/post-group-readiness.service';
import { recordReleaseStatusTransition } from '@api/collections/post-groups/services/post-group-release-transition.util';
import { tikTokDeliverySettings } from '@api/collections/post-groups/services/post-group-tiktok-delivery.util';
import {
  categoryAfterMediaRewrite,
  InvalidChannelTargetScheduleException,
  toChannelTargetError,
} from '@api/collections/posts/services/channel-target-schedule-validation.util';
import { replacePostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import type { ScheduledPostWorkflowSource } from '@api/collections/posts/services/scheduled-post-workflow-definition';
import type { ScheduledPostWorkflowQueueService } from '@api/collections/posts/services/scheduled-post-workflow-queue.service';
import type { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  type ApiKeyPublishingContext,
  assertApiKeyPublishingScope,
} from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import {
  canTransitionPostLifecycle,
  type PostLifecycleMutation,
  type PostLifecycleService,
  scopedWhere,
} from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  CredentialPlatform,
  PostCategory,
  PublishApprovalStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  type ChannelTargetValidationResult,
  validateChannelTargetSettings,
} from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import {
  type ChannelTargetInput,
  parseKnownPostVisibility,
  type UpdateChannelTargetInput,
  type UpdateReleaseGroupInput,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  isManualPostErrorCode,
  normalizeChannelTargetSettings,
  parseXQuotedPostId,
  resolveQuoteTweetId,
} from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';
import type {
  IPublishingProviderReadiness,
  IReleaseGroup,
  PostGroupCreateProvenance,
} from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { BadRequestException, ConflictException } from '@nestjs/common';

export type PostGroupTargetOperationDependencies = {
  contractService: PostGroupContractService;
  ensureReleaseForPost: (
    organizationId: string,
    userId: string,
    postId: string,
  ) => Promise<IReleaseGroup>;
  enqueueReleaseTargets: (
    release: IReleaseGroup,
    userId: string,
    targetIds?: string[],
    source?: ScheduledPostWorkflowSource,
  ) => Promise<void>;
  persistenceService: PostGroupPersistenceService;
  postLifecycleService: PostLifecycleService;
  prisma: PrismaService;
  publishApprovalsService: PublishApprovalsService;
  readinessService: PostGroupReadinessService;
  scheduledPostWorkflowQueue: ScheduledPostWorkflowQueueService;
};

export const GROUP_ACTION_STATES = new Set<string>([
  TargetExecutionState.DRAFT,
  TargetExecutionState.SCHEDULED,
  TargetExecutionState.PAUSED,
  TargetExecutionState.FAILED,
]);

export type ReleaseTargetUpdateContext = {
  currentTargets: readonly SchedulerPostTarget[];
  groupId: string;
  input: UpdateReleaseGroupInput;
  /**
   * The edit is a text-only fix of a release whose every target has already
   * published (`classifyReleaseEdit`). Only then does the stored text of a
   * published target follow the caption; absent means no.
   */
  isPublishedCaptionEdit?: boolean;
  organizationId: string;
  userId: string;
};

type SchedulePostGroupTargetParams = {
  groupId: string;
  organizationId: string;
  provenance?: PostGroupCreateProvenance;
  scheduledDate: Date;
  targetId: string;
  userId: string;
  workflowSource: ScheduledPostWorkflowSource;
};

type CanonicalReleaseLookup = {
  groupId: string;
  organizationId: string;
  targetId: string;
  userId: string;
};

type UpdatePostGroupTargetParams = CanonicalReleaseLookup & {
  apiKeyContext?: ApiKeyPublishingContext;
  body: unknown;
};

type ScheduledTargetResult = {
  isDueNow: boolean;
  release: IReleaseGroup;
};

function changesPublishedTargetState(input: UpdateChannelTargetInput): boolean {
  return (
    input.executionState === TargetExecutionState.PUBLISHED ||
    input.executionState === TargetExecutionState.PUBLISHING ||
    input.externalProviderId !== undefined ||
    input.externalShortcode !== undefined ||
    input.publishedAt !== undefined ||
    input.url !== undefined
  );
}

function assertWorkflowSourceTarget(
  workflowSource: ScheduledPostWorkflowSource,
  platform: CredentialPlatform,
  category: PostCategory | undefined,
): void {
  if (
    workflowSource === 'tiktok_app' &&
    (platform !== CredentialPlatform.TIKTOK ||
      (category !== PostCategory.VIDEO && category !== PostCategory.REEL))
  ) {
    throw new BadRequestException(
      'Publish via TikTok App is only available for TikTok videos.',
    );
  }
}

export async function schedulePostGroupTarget(
  params: SchedulePostGroupTargetParams,
  dependencies: PostGroupTargetOperationDependencies,
): Promise<IReleaseGroup> {
  const groupId = await resolveCanonicalReleaseId(
    {
      groupId: params.groupId,
      organizationId: params.organizationId,
      targetId: params.targetId,
      userId: params.userId,
    },
    dependencies,
  );
  const resolvedParams = { ...params, groupId };
  const isDueNow = resolvedParams.scheduledDate.getTime() <= Date.now() + 5000;
  const scheduled = await dependencies.prisma.$transaction((tx) =>
    scheduleTargetInTransaction(tx, resolvedParams, dependencies, isDueNow),
  );

  if (scheduled.isDueNow) {
    await dependencies.enqueueReleaseTargets(
      scheduled.release,
      resolvedParams.userId,
      [resolvedParams.targetId],
      resolvedParams.workflowSource,
    );
  }
  return scheduled.release;
}

async function scheduleTargetInTransaction(
  tx: SchedulerTx,
  params: SchedulePostGroupTargetParams,
  dependencies: PostGroupTargetOperationDependencies,
  isDueNow: boolean,
): Promise<ScheduledTargetResult> {
  const group = await dependencies.persistenceService.getGroupOrThrow(
    tx,
    params.organizationId,
    params.groupId,
  );
  const target = await dependencies.persistenceService.getTargetOrThrow(
    tx,
    params.organizationId,
    group.id,
    params.targetId,
  );

  dependencies.contractService.assertSchedulableTarget(group, target);
  const platform = dependencies.contractService.parseCredentialPlatform(
    target.platform,
  );
  assertWorkflowSourceTarget(params.workflowSource, platform, target.category);

  const targetInput: ChannelTargetInput = {
    credentialId: target.credentialId,
    platform,
    scheduledDate: params.scheduledDate.toISOString(),
    settings: dependencies.contractService.asRecord(target.targetSettings),
    timezone: target.timezone,
    visibility: dependencies.contractService.toPostVisibility(
      target.visibility,
    ),
  };
  const credentials = await dependencies.persistenceService.resolveCredentials(
    tx,
    params.organizationId,
    [targetInput],
  );
  await dependencies.persistenceService.resolveBrandId(
    tx,
    params.organizationId,
    group.brandId,
    credentials,
  );

  const validation = validateChannelTargetSettings({
    caption: group.baseContent,
    credentialId: targetInput.credentialId,
    media: dependencies.contractService.toTargetValidationMedia(group, target),
    platform: targetInput.platform,
    publishMode: isDueNow ? 'publish_now' : 'scheduled',
    settings: targetInput.settings ?? {},
    visibility: targetInput.visibility,
  });
  if (!validation.valid) {
    throw dependencies.contractService.invalidTargetException(
      targetInput,
      validation,
    );
  }

  const readinessByCredential =
    await dependencies.readinessService.resolveForCredentials(
      tx,
      params.organizationId,
      [targetInput.credentialId],
    );
  const readiness = readinessByCredential.get(targetInput.credentialId);
  dependencies.readinessService.assertSchedulable(targetInput, readiness);
  if (isDueNow) {
    await dependencies.readinessService.assertXPostingAllowed(
      params.organizationId,
      [targetInput],
      group.baseContent,
    );
  }

  const isExactReplay =
    target.targetExecutionState === TargetExecutionState.SCHEDULED &&
    target.scheduledDate?.getTime() === params.scheduledDate.getTime() &&
    dependencies.contractService.matchesScheduleProvenance(
      target,
      params.provenance,
    );
  if (!isExactReplay) {
    const transition = await dependencies.postLifecycleService.transition(
      {
        actorId: params.userId,
        groupId: group.id,
        guard: {
          expectedUpdatedAt: target.updatedAt,
          priorExecutionStates: [
            target.targetExecutionState as TargetExecutionState,
          ],
        },
        mutation: {
          ...buildScheduleMutation(
            params,
            readiness ?? validation.readiness,
            validation,
            dependencies.contractService,
          ),
          ...dependencies.contractService.freshAttemptMutation(target),
          ...(platform === CredentialPlatform.TIKTOK && {
            targetSettings: tikTokDeliverySettings(
              dependencies.contractService.asRecord(target.targetSettings),
              params.workflowSource,
            ),
          }),
        },
        nextState: TargetExecutionState.SCHEDULED,
        organizationId: params.organizationId,
        postId: target.id,
        reason: 'Channel target scheduled',
      },
      tx,
    );
    if (transition.kind === 'stale') {
      throw new ConflictException(
        'Channel target changed while scheduling. Refresh and retry.',
      );
    }
  }

  // The comment posts copy the target's state: a draft release's comment is
  // still DRAFT, where the publish worker never loads it.
  await syncReleaseAttachmentPosts(tx, {
    editableStates: GROUP_ACTION_STATES,
    group,
    organizationId: params.organizationId,
    targets: [
      await dependencies.persistenceService.getTargetOrThrow(
        tx,
        params.organizationId,
        group.id,
        params.targetId,
      ),
    ],
    userId: params.userId,
  });

  await dependencies.publishApprovalsService.createForCurrentPost({
    actorUserId: params.userId,
    ...(params.provenance?.agentContextVersion !== undefined && {
      contextVersion: params.provenance.agentContextVersion,
    }),
    mode: isDueNow ? 'immediate' : 'scheduled',
    organizationId: params.organizationId,
    postId: target.id,
    provenance: {
      releaseId: group.id,
      surface:
        params.provenance?.source === 'post-desk'
          ? 'post-desk-schedule'
          : 'agent-schedule-post',
    },
    transaction: tx,
  });

  const release =
    await dependencies.persistenceService.hydrateWithDerivedStatus(
      tx,
      params.organizationId,
      group.id,
    );
  return { isDueNow, release };
}

function buildScheduleMutation(
  params: SchedulePostGroupTargetParams,
  readiness: IPublishingProviderReadiness | null | undefined,
  validation: ChannelTargetValidationResult,
  contractService: PostGroupContractService,
): PostLifecycleMutation {
  return {
    ...(params.provenance?.agentContextSource && {
      agentContextSource: params.provenance.agentContextSource,
    }),
    ...(params.provenance?.agentContextVersion !== undefined && {
      agentContextVersion: params.provenance.agentContextVersion,
    }),
    ...(params.provenance?.workflowExecutionId && {
      workflowExecutionId: params.provenance.workflowExecutionId,
    }),
    ...(params.provenance?.agentStrategyId && {
      agentStrategyId: params.provenance.agentStrategyId,
    }),
    ...(params.provenance?.agentThreadId && {
      agentThreadId: params.provenance.agentThreadId,
    }),
    scheduledDate: params.scheduledDate,
    targetReadiness: contractService.toReadinessJson(readiness),
    targetValidationIssues: contractService.validationIssues(validation),
    targetValidationState: validation.validationState,
  };
}

function alignYouTubeVisibilityUpdate(
  existing: SchedulerPostTarget,
  input: UpdateChannelTargetInput,
  contractService: PostGroupContractService,
): UpdateChannelTargetInput {
  if (
    existing.platform !== CredentialPlatform.YOUTUBE ||
    input.visibility === undefined ||
    parseKnownPostVisibility(input.settings?.privacyStatus)
  ) {
    return input;
  }
  return {
    ...input,
    settings: {
      ...contractService.asRecord(existing.targetSettings),
      ...input.settings,
      privacyStatus: input.visibility,
    },
  };
}

async function resolveCanonicalReleaseId(
  params: CanonicalReleaseLookup,
  dependencies: PostGroupTargetOperationDependencies,
): Promise<string> {
  const existing = await dependencies.prisma.postGroup.findFirst({
    select: { id: true },
    where: scopedWhere(params.organizationId, { id: params.groupId }),
  });
  if (existing) {
    return existing.id;
  }
  const release = await dependencies.ensureReleaseForPost(
    params.organizationId,
    params.userId,
    params.targetId,
  );
  return release.id;
}

/**
 * Group-level publish has no target id. A legacy grouping value is resolved
 * only while a single non-deleted root post in this organization still
 * carries it. After that post is rebound, a retry with the old id 404s.
 * Per-target schedule and publish stay idempotent through
 * `ensureReleaseForPost`.
 */
export async function resolvePublishNowReleaseId(
  organizationId: string,
  userId: string,
  groupId: string,
  dependencies: Pick<
    PostGroupTargetOperationDependencies,
    'ensureReleaseForPost' | 'prisma'
  >,
): Promise<string> {
  const existing = await dependencies.prisma.postGroup.findFirst({
    select: { id: true },
    where: scopedWhere(organizationId, { id: groupId }),
  });
  if (existing) {
    return existing.id;
  }

  const roots = await dependencies.prisma.post.findMany({
    orderBy: { id: 'asc' },
    select: { id: true },
    take: 2,
    where: scopedWhere(organizationId, {
      groupId,
      parentId: null,
    }),
  });
  const root = roots[0];
  if (!root) {
    throw new NotFoundException('PostGroup', groupId);
  }
  if (roots.length > 1) {
    throw new BadRequestException(
      'This grouping has several posts. Publish each target separately.',
    );
  }

  const release = await dependencies.ensureReleaseForPost(
    organizationId,
    userId,
    root.id,
  );
  return release.id;
}

/**
 * `reapproveEditedTarget` pauses the edited target when its re-approval fails.
 * The release status is derived, so the pause is written on the release here,
 * with its reason, or nothing would say why the post left the queue.
 */
async function recordPausedByFailedReapproval(
  params: UpdatePostGroupTargetParams,
  groupId: string,
  result: { release: IReleaseGroup },
  dependencies: PostGroupTargetOperationDependencies,
): Promise<void> {
  const after = await dependencies.persistenceService.hydrateWithDerivedStatus(
    dependencies.prisma,
    params.organizationId,
    groupId,
  );
  if (after.status === result.release.status) return;
  await recordReleaseStatusTransition(
    dependencies.prisma,
    dependencies.contractService,
    {
      actorId: params.userId,
      from: result.release.status,
      groupId,
      organizationId: params.organizationId,
      reason: 'Re-approval of the edited channel target failed',
      to: after.status,
    },
  );
}

export async function updatePostGroupTarget(
  params: UpdatePostGroupTargetParams,
  dependencies: PostGroupTargetOperationDependencies,
): Promise<IReleaseGroup> {
  const input = dependencies.contractService.parseTargetInput(params.body);
  assertApiKeyPublishingScope(
    params.apiKeyContext ?? {},
    changesPublishedTargetState(input) ? 'publish' : 'schedule',
  );

  const groupId = await resolveCanonicalReleaseId(params, dependencies);
  const result = await dependencies.prisma.$transaction((tx) =>
    updateTargetInTransaction(tx, { ...params, groupId }, input, dependencies),
  );
  if (
    input.scheduledDate !== undefined ||
    input.settings !== undefined ||
    input.timezone !== undefined ||
    input.visibility !== undefined
  ) {
    try {
      await reapproveEditedTarget(
        {
          postLifecycleService: dependencies.postLifecycleService,
          publishApprovalsService: dependencies.publishApprovalsService,
        },
        {
          groupId,
          manualRetry: Boolean(result.manualRetryApproval),
          organizationId: params.organizationId,
          release: result.release,
          targetId: params.targetId,
          userId: params.userId,
        },
      );
    } catch (error: unknown) {
      await recordPausedByFailedReapproval(
        params,
        groupId,
        result,
        dependencies,
      );
      throw error;
    }
  }
  if (result.manualRetryApproval) {
    const approval = result.manualRetryApproval;
    await dependencies.scheduledPostWorkflowQueue.enqueue({
      approvalId: approval.id,
      operationId: approval.operationId,
      organizationId: params.organizationId,
      postId: params.targetId,
      source: 'manual_retry',
      userId: params.userId,
      versionPinId: approval.artifactVersionPinId,
    });
  }
  return result.release;
}

async function updateTargetInTransaction(
  tx: SchedulerTx,
  params: UpdatePostGroupTargetParams,
  input: UpdateChannelTargetInput,
  dependencies: PostGroupTargetOperationDependencies,
) {
  const group = await dependencies.persistenceService.getGroupOrThrow(
    tx,
    params.organizationId,
    params.groupId,
  );
  const existing = await dependencies.persistenceService.getTargetOrThrow(
    tx,
    params.organizationId,
    group.id,
    params.targetId,
  );
  const alignedInput = completeManualPostUpdate(
    existing,
    alignYouTubeVisibilityUpdate(existing, input, dependencies.contractService),
  );
  const validation = dependencies.contractService.validateTargetUpdate(
    group,
    existing,
    alignedInput,
  );
  const { isManualRetry, manualRetryApproval } = await resolveManualRetry(
    {
      existing,
      groupId: params.groupId,
      input: alignedInput,
      organizationId: params.organizationId,
      targetId: params.targetId,
      tx,
      userId: params.userId,
    },
    dependencies,
  );
  const targetMutation = buildTargetMutation(
    alignedInput,
    existing.platform,
    isManualRetry,
    validation,
    dependencies.contractService,
  );

  if (alignedInput.executionState !== undefined) {
    await dependencies.postLifecycleService.transition(
      {
        actorId: params.userId,
        error: isManualRetry ? null : alignedInput.error,
        groupId: group.id,
        mutation: targetMutation,
        nextState: alignedInput.executionState,
        organizationId: params.organizationId,
        postId: existing.id,
        reason: isManualRetry ? 'Manual retry requested' : undefined,
      },
      tx,
    );
  } else {
    await tx.post.updateMany({
      data: {
        ...targetMutation,
        ...(alignedInput.error !== undefined && {
          targetError: alignedInput.error
            ? dependencies.contractService.toJson(alignedInput.error)
            : Prisma.JsonNull,
        }),
      },
      where: scopedWhere(params.organizationId, { id: existing.id }),
    });
  }

  return {
    manualRetryApproval,
    release: await dependencies.persistenceService.hydrateWithDerivedStatus(
      tx,
      params.organizationId,
      group.id,
    ),
  };
}

/**
 * Marking a quote the person posted by hand as published: when they give the
 * link, its post id becomes the external id so analytics can find the post, and
 * the publish time defaults to now.
 */
function completeManualPostUpdate(
  existing: SchedulerPostTarget,
  input: UpdateChannelTargetInput,
): UpdateChannelTargetInput {
  const error = existing.targetError;
  const isManualPost =
    existing.targetExecutionState === TargetExecutionState.FAILED &&
    error !== null &&
    typeof error === 'object' &&
    !Array.isArray(error) &&
    isManualPostErrorCode(
      typeof error.code === 'string' ? error.code : undefined,
    );
  if (
    !isManualPost ||
    input.executionState !== TargetExecutionState.PUBLISHED
  ) {
    return input;
  }
  const postId = input.url ? parseXQuotedPostId(input.url) : undefined;
  const externalProviderId = input.externalProviderId ?? postId;
  // A bare id is not a link anyone can open, so keep the post by its X address.
  const url =
    postId && input.url?.trim() === postId
      ? `https://x.com/i/web/status/${postId}`
      : input.url;
  return {
    ...input,
    ...(url ? { url } : {}),
    ...(externalProviderId ? { externalProviderId } : {}),
    publishedAt: input.publishedAt ?? new Date().toISOString(),
  };
}

function buildTargetMutation(
  input: UpdateChannelTargetInput,
  platform: string,
  isManualRetry: boolean,
  validation: ReturnType<PostGroupContractService['validateTargetUpdate']>,
  contractService: PostGroupContractService,
): PostLifecycleMutation {
  return {
    ...(isManualRetry && { lastAttemptAt: null, retryCount: 0 }),
    ...(input.externalProviderId !== undefined && {
      externalId: input.externalProviderId,
    }),
    ...(input.externalShortcode !== undefined && {
      externalShortcode: input.externalShortcode,
    }),
    ...(input.idempotencyKey !== undefined && {
      targetIdempotencyKey: input.idempotencyKey,
    }),
    ...(input.lastAttemptAt !== undefined && {
      lastAttemptAt: contractService.toDate(input.lastAttemptAt),
    }),
    ...(input.order !== undefined && { order: input.order }),
    ...(input.publishedAt !== undefined && {
      publishedAt: contractService.toDate(input.publishedAt),
    }),
    ...(input.readiness !== undefined && {
      targetReadiness: input.readiness
        ? contractService.toJson(input.readiness)
        : Prisma.JsonNull,
    }),
    ...(input.retryCount !== undefined && { retryCount: input.retryCount }),
    ...(input.scheduledDate !== undefined && {
      scheduledDate: contractService.toDate(input.scheduledDate),
    }),
    // Settings are replaced as a whole, so the quoted post follows them: a
    // write without one clears the quote.
    ...(input.settings !== undefined && {
      ...(platform === CredentialPlatform.TWITTER && {
        quoteTweetId: resolveQuoteTweetId(
          platform,
          normalizeChannelTargetSettings(platform, input.settings),
        ),
      }),
      targetSettings: contractService.toJson(
        normalizeChannelTargetSettings(platform, input.settings),
      ),
    }),
    ...(input.visibility !== undefined && { visibility: input.visibility }),
    ...(input.timezone !== undefined && { timezone: input.timezone }),
    ...(input.url !== undefined && { url: input.url }),
    ...(input.validationIssues !== undefined && {
      targetValidationIssues: input.validationIssues,
    }),
    ...(input.validationState !== undefined && {
      targetValidationState: input.validationState,
    }),
    ...(validation && {
      targetValidationIssues: contractService.validationIssues(validation),
      targetValidationState: validation.validationState,
    }),
  };
}

async function resolveManualRetry(
  params: ResolveManualRetryParams,
  dependencies: PostGroupTargetOperationDependencies,
): Promise<ManualRetryResolution> {
  const isManualRetry =
    params.existing.targetExecutionState === TargetExecutionState.FAILED &&
    params.input.executionState === TargetExecutionState.SCHEDULED;
  if (isManualRetry) {
    const approval =
      await dependencies.publishApprovalsService.createForCurrentPost({
        actorUserId: params.userId,
        mode: 'scheduled',
        organizationId: params.organizationId,
        postId: params.targetId,
        provenance: {
          releaseId: params.groupId,
          surface: 'post-groups-manual-retry',
        },
        transaction: params.tx,
      });
    const provenance = {
      ...approval.provenance,
      manualRetryCommand: {
        releaseId: params.groupId,
        requestedByUserId: params.userId,
        targetId: params.targetId,
        version: 1,
      },
    };
    await params.tx.publishApproval.update({
      data: { provenance: dependencies.contractService.toJson(provenance) },
      where: { id: approval.id, organizationId: approval.organizationId },
    });
    return {
      isManualRetry,
      manualRetryApproval: { ...approval, provenance },
    };
  }

  const approvalId = params.existing.publishApprovalId;
  const canReplay =
    params.existing.targetExecutionState === TargetExecutionState.SCHEDULED &&
    params.input.executionState === TargetExecutionState.SCHEDULED &&
    approvalId;
  if (!canReplay) {
    return { isManualRetry };
  }

  const row = await params.tx.publishApproval.findFirst({
    where: {
      id: approvalId,
      organizationId: params.organizationId,
      postId: params.targetId,
    },
  });
  if (!row) {
    return { isManualRetry };
  }

  const approval = dependencies.publishApprovalsService.toPublicInterface(row);
  const isDurableRetry =
    (approval.status === PublishApprovalStatus.APPROVED ||
      approval.status === PublishApprovalStatus.QUEUED ||
      approval.status === PublishApprovalStatus.FAILED) &&
    Boolean(approval.provenance.manualRetryCommand);

  return isDurableRetry
    ? { isManualRetry, manualRetryApproval: approval }
    : { isManualRetry };
}

export async function applyReleaseTargetUpdates(
  tx: SchedulerTx,
  context: ReleaseTargetUpdateContext,
  dependencies: PostGroupTargetOperationDependencies,
): Promise<void> {
  const targetUpdate: PostLifecycleMutation = {};
  if (context.input.baseContent !== undefined) {
    targetUpdate.description = context.input.baseContent;
  }
  if (context.input.scheduledDate !== undefined) {
    targetUpdate.scheduledDate = dependencies.contractService.toDate(
      context.input.scheduledDate,
    );
  }
  if (context.input.timezone !== undefined) {
    targetUpdate.timezone = context.input.timezone;
  }

  // A release-level media rewrite (#5193) must reach every target's own
  // copy before anything re-validates against it: each target's
  // `ingredients` relation mirrors `PostGroup.media` (set at
  // target-creation time) and otherwise drifts silently the first time the
  // caller edits media without also touching status. The category follows
  // the new media in the same write, or publishers would read the old kind
  // (e.g. an IMAGE target with its media removed).
  if (context.input.media !== undefined) {
    const newIngredientIds = dependencies.contractService.orderedMediaAssetIds(
      context.input.media,
    );
    const derivedCategory =
      await dependencies.persistenceService.resolveTargetCategory(
        tx,
        context.organizationId,
        context.input.media,
      );
    for (const target of context.currentTargets) {
      if (!GROUP_ACTION_STATES.has(target.targetExecutionState)) {
        continue;
      }
      await tx.post.update({
        data: {
          category: categoryAfterMediaRewrite(target.category, derivedCategory),
          ingredientLinks: replacePostIngredientLinks(newIngredientIds),
        },
        where: scopedWhere(context.organizationId, { id: target.id }),
      });
    }
  }
  const mediaOrCaptionChanged =
    context.input.media !== undefined ||
    context.input.baseContent !== undefined;

  if (context.input.status !== undefined) {
    const nextState = dependencies.contractService.toTargetState(
      context.input.status,
    );
    for (const target of context.currentTargets) {
      if (!GROUP_ACTION_STATES.has(target.targetExecutionState)) {
        continue;
      }
      await transitionReleaseTargetOrFail(
        tx,
        context,
        dependencies,
        target,
        nextState,
        targetUpdate,
      );
    }
  } else {
    if (Object.keys(targetUpdate).length > 0) {
      await tx.post.updateMany({
        data: targetUpdate,
        where: scopedWhere(context.organizationId, {
          groupId: context.groupId,
          // Targets only: a comment shares the group and must keep its own
          // text when the caption is edited.
          parentId: null,
          targetExecutionState: { in: Array.from(GROUP_ACTION_STATES) },
        }),
      });
    }
    // The stored text of a target that is already out follows the caption only
    // when the owner fixed it on every channel (a published caption edit).
    // Any other edit leaves a published target as it went out. Nothing is sent
    // or re-queued.
    if (
      context.isPublishedCaptionEdit === true &&
      context.input.baseContent !== undefined
    ) {
      await tx.post.updateMany({
        data: { description: context.input.baseContent },
        where: scopedWhere(context.organizationId, {
          groupId: context.groupId,
          parentId: null,
          targetExecutionState: TargetExecutionState.PUBLISHED,
        }),
      });
    }
    // Neither branch above routes an already-SCHEDULED target through
    // `PostLifecycleService`, so a media/caption-only edit that leaves
    // `status` untouched would otherwise leave a now-invalid target
    // SCHEDULED. Re-check it directly and fail it with the contract reason.
    if (mediaOrCaptionChanged) {
      for (const target of context.currentTargets) {
        if (target.targetExecutionState !== TargetExecutionState.SCHEDULED) {
          continue;
        }
        await transitionReleaseTargetOrFail(
          tx,
          context,
          dependencies,
          target,
          TargetExecutionState.SCHEDULED,
          targetUpdate,
        );
      }
    }
  }

  await syncAttachmentPostsAfterUpdate(tx, context, dependencies);
}

/**
 * The publish worker sends child posts, not the release's attachment JSON, so
 * an edit that adds a first comment, or moves the post to SCHEDULED, has to
 * reach the child posts too.
 */
async function syncAttachmentPostsAfterUpdate(
  tx: SchedulerTx,
  context: ReleaseTargetUpdateContext,
  dependencies: PostGroupTargetOperationDependencies,
): Promise<void> {
  const { input, organizationId } = context;
  if (
    input.attachments === undefined &&
    input.scheduledDate === undefined &&
    input.status === undefined &&
    input.timezone === undefined
  ) {
    return;
  }

  const group = await dependencies.persistenceService.getGroupOrThrow(
    tx,
    organizationId,
    context.groupId,
  );
  const targets = await dependencies.persistenceService.getTargets(
    tx,
    organizationId,
    context.groupId,
  );
  await syncReleaseAttachmentPosts(tx, {
    editableStates: GROUP_ACTION_STATES,
    group,
    organizationId,
    targets,
    userId: context.userId,
  });
}

/**
 * Transition one release target, catching a channel-contract failure
 * (#5193) so it fails just that target instead of the whole release update
 * — a release fans this out over every target it holds.
 */
async function transitionReleaseTargetOrFail(
  tx: SchedulerTx,
  context: ReleaseTargetUpdateContext,
  dependencies: PostGroupTargetOperationDependencies,
  target: SchedulerPostTarget,
  nextState: TargetExecutionState,
  mutation: PostLifecycleMutation,
): Promise<void> {
  try {
    await dependencies.postLifecycleService.transition(
      {
        actorId: context.userId,
        groupId: context.groupId,
        mutation,
        nextState,
        organizationId: context.organizationId,
        postId: target.id,
        reason: 'Release lifecycle updated',
      },
      tx,
    );
  } catch (error: unknown) {
    if (!(error instanceof InvalidChannelTargetScheduleException)) {
      throw error;
    }
    const recoveryState = canTransitionPostLifecycle(
      target.targetExecutionState as TargetExecutionState,
      TargetExecutionState.FAILED,
    )
      ? TargetExecutionState.FAILED
      : (target.targetExecutionState as TargetExecutionState);
    await dependencies.postLifecycleService.transition(
      {
        actorId: context.userId,
        error: toChannelTargetError(error.validation),
        groupId: context.groupId,
        nextState: recoveryState,
        organizationId: context.organizationId,
        postId: target.id,
        reason: 'Channel target failed validation after a release update',
      },
      tx,
    );
  }
}
