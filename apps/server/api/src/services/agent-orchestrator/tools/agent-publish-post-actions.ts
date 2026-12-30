import { createHash } from 'node:crypto';
import type { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import { CreatePostDto } from '@api/collections/posts/dto/create-post.dto';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import { handoffDraftToApprovals } from '@api/services/agent-orchestrator/tools/agent-draft-approvals-handoff.util';
import {
  checkSavedDraftCopy,
  type DraftCopyChecker,
} from '@api/services/agent-orchestrator/tools/agent-draft-brand-check.util';
import {
  readDraftFirstComment,
  saveDraftFirstComment,
} from '@api/services/agent-orchestrator/tools/agent-draft-first-comment.util';
import { resolveConfirmedPublishTargets } from '@api/services/agent-orchestrator/tools/agent-publish-confirmed-targets.util';
import {
  type DraftMediaLookup,
  resolveDraftMediaUrls,
} from '@api/services/agent-orchestrator/tools/agent-publish-draft-media.util';
import { resolveAgentPublishMediaGate } from '@api/services/agent-orchestrator/tools/agent-publish-media-readiness.util';
import {
  collectInvalidTargetBlockers,
  formatTargetBlockersError,
  readCredentialId,
  toCanonicalChannelTarget,
} from '@api/services/agent-orchestrator/tools/agent-publish-target.util';
import { createAgentRelease } from '@api/services/agent-orchestrator/tools/agent-release-outcome.util';
import {
  readAgentScheduleValidationError,
  SAFE_AGENT_SCHEDULE_ERROR,
} from '@api/services/agent-orchestrator/tools/agent-schedule-error.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import type { AutonomousPublishPolicyService } from '@api/services/autonomous-publishing/autonomous-publish-policy.service';
import type { TurboRunService } from '@api/services/turbo-run/turbo-run.service';
import {
  AgentAutonomyMode,
  AgentPublishDecision,
  type Platform,
  PostCategory,
  PostVisibility,
  parsePlatform,
  ReleaseStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  type AgentPublishMediaAssessment,
  type AgentPublishPolicyResult,
  evaluateAgentPublishPolicy,
} from '@genfeedai/contracts/api-types/contracts/agent-publish-policy.contract';
import { resolvePostVisibility } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  AgentToolResult,
  IReleaseGroup,
  ScheduleCanonicalPostInput,
} from '@genfeedai/contracts/interfaces';
import { serializeAgentPost } from '@genfeedai/serializers';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';
import { z } from 'zod';

const STRICT_SCHEDULE_DATE_SCHEMA = z.string().datetime({ offset: true });

type PublishRequest = {
  caption: string | undefined;
  platforms: string[];
  requestedScheduledAt: string | undefined;
  requestedTargets: Parameters<
    typeof resolveConfirmedPublishTargets
  >[0]['requestedTargets'];
};

type PublishPolicy = {
  autonomyMode: AgentAutonomyMode;
  result: AgentPublishPolicyResult;
};

function restrictProactiveTextDraftPolicy(
  policy: PublishPolicy,
  ctx: ToolExecutionContext,
): PublishPolicy {
  return ctx.proactiveTextDraftOnly
    ? {
        autonomyMode: AgentAutonomyMode.SUPERVISED,
        result: evaluateAgentPublishPolicy({
          autonomyMode: AgentAutonomyMode.SUPERVISED,
          brandAllowsAutoPublish: false,
          channelAllowsAutoPublish: false,
        }),
      }
    : policy;
}

export async function createProactiveAgentTextPost(
  params: Record<string, unknown>,
  ctx: ToolExecutionContext,
  visibility: PostVisibility,
  deps: {
    turboRunService?: TurboRunService;
    postGroupsService: PostGroupsService;
    readPublishRequest: (params: Record<string, unknown>) => PublishRequest;
    resolveBrandCredentials: (params: {
      brandId: unknown;
      organizationId: string;
      platforms?: string[];
    }) => Promise<Array<Record<string, unknown>>>;
    resolvePublishPolicy: (params: {
      brandId?: string;
      caption?: string;
      channelAllowsAutoPublish: boolean;
      scheduledAt?: string;
      ctx: ToolExecutionContext;
      targets: Array<{ credentialId: string; platform: string }>;
    }) => Promise<PublishPolicy>;
    writePublishAudit: (params: {
      brandId: string | null;
      channels: string[];
      ctx: ToolExecutionContext;
      policy: PublishPolicy;
      postGroupId: string;
    }) => Promise<void>;
  },
): Promise<AgentToolResult> {
  const { caption, platforms, requestedTargets, requestedScheduledAt } =
    deps.readPublishRequest(params);
  const brandId = ctx.validatedScope?.brandId;
  if (
    !brandId ||
    !ctx.runId ||
    !ctx.strategyId ||
    !caption ||
    !platforms.length ||
    !deps.turboRunService
  ) {
    return {
      creditsUsed: 0,
      success: false,
      error:
        'Agent drafts require scoped strategy, run, content, connected platforms and review storage.',
    };
  }
  if (
    requestedScheduledAt &&
    (!STRICT_SCHEDULE_DATE_SCHEMA.safeParse(requestedScheduledAt).success ||
      new Date(requestedScheduledAt).getTime() <= Date.now())
  )
    return {
      creditsUsed: 0,
      success: false,
      error: 'scheduledAt must be a future ISO timestamp.',
    };
  const credentials = await deps.resolveBrandCredentials({
    brandId,
    organizationId: ctx.organizationId,
    platforms,
  });
  const credentialsById = new Map(
    credentials.flatMap((credential) => {
      const id = readCredentialId(credential.id);
      return id ? [[id, credential] as const] : [];
    }),
  );
  const resolved = resolveConfirmedPublishTargets({
    credentials,
    credentialsById,
    requestedTargets,
    visibility,
  });
  if ('error' in resolved) return resolved.error;
  if (
    platforms.some(
      (platform) =>
        !resolved.targets.some((target) => target.platform === platform),
    )
  )
    return {
      creditsUsed: 0,
      success: false,
      error: 'Every target platform requires a connected account.',
    };
  const blockers = collectInvalidTargetBlockers({
    caption,
    media: [],
    publishMode: requestedScheduledAt ? 'scheduled' : 'publish_now',
    targets: resolved.payloads.map((target) => ({ ...target, caption })),
    visibility,
  });
  if (blockers.length)
    return {
      creditsUsed: 0,
      success: false,
      error: formatTargetBlockersError(blockers),
    };
  const policy = restrictProactiveTextDraftPolicy(
    await deps.resolvePublishPolicy({
      ctx,
      brandId,
      caption,
      scheduledAt: requestedScheduledAt,
      targets: resolved.targets,
      channelAllowsAutoPublish: true,
    }),
    ctx,
  );
  const requiresApproval =
    policy.result.decision === AgentPublishDecision.DENIED;
  const scheduledAt = requiresApproval ? undefined : requestedScheduledAt;
  const idempotencyKey = createHash('sha256')
    .update(
      JSON.stringify([
        ctx.organizationId,
        ctx.runId,
        caption,
        resolved.targets,
        requestedScheduledAt,
        visibility,
      ]),
    )
    .digest('hex');
  const outcome = await createAgentRelease({
    create: () =>
      deps.postGroupsService.create(
        ctx.organizationId,
        ctx.userId,
        {
          brandId,
          baseContent: caption,
          title: readOptionalString(params.title) ?? caption.slice(0, 100),
          media: [],
          idempotencyKey,
          status: scheduledAt ? ReleaseStatus.SCHEDULED : ReleaseStatus.DRAFT,
          ...(scheduledAt ? { scheduledDate: scheduledAt } : {}),
          timezone: 'UTC',
          targets: resolved.targets.map((target, order) =>
            toCanonicalChannelTarget({
              ...target,
              order,
              caption,
              scheduledAt,
              visibility,
            }),
          ),
        },
        idempotencyKey,
        {
          source: 'agent',
          agentStrategyId: ctx.strategyId,
          replacesDraftId: readOptionalString(params.draftPostId),
          workflowExecutionId: ctx.runId,
          agentThreadId: ctx.threadId,
          agentContextSource: ctx.validatedScope?.source,
          agentContextVersion: ctx.validatedScope?.contextVersion,
        },
      ),
    draftOnly: ctx.proactiveTextDraftOnly,
    channels: platforms,
    publishNow:
      !requiresApproval && !scheduledAt
        ? (id) =>
            deps.postGroupsService.publishNow(
              ctx.organizationId,
              ctx.userId,
              id,
            )
        : undefined,
    audit: (postGroupId, channels) =>
      deps.writePublishAudit({ brandId, channels, ctx, policy, postGroupId }),
  });
  if ('failure' in outcome) return outcome.failure;
  const { release } = outcome;
  if (requiresApproval)
    await deps.turboRunService.createManualReviewTurboRun(
      {
        brandId,
        agentStrategyId: ctx.strategyId,
        items: (release.targets ?? []).map((target) => ({
          format: 'post',
          postId: String(target.id),
          platform: String(target.platform),
          caption,
          scheduledDate: requestedScheduledAt,
          workflowExecutionId: ctx.runId,
        })),
      },
      ctx.userId,
      ctx.organizationId,
      `agent-review:${idempotencyKey}`,
    );
  return {
    creditsUsed: 0,
    success: true,
    data: {
      postIds: (release.targets ?? []).map((target) => String(target.id)),
      releaseId: release.id,
      ...(requiresApproval ? { requiredAction: 'approval' } : {}),
    },
  };
}

export async function scheduleAgentPost(
  params: Record<string, unknown>,
  ctx: ToolExecutionContext,
  deps: {
    assertPublishingScope: (
      ctx: ToolExecutionContext,
      resourceBrandId: string | undefined,
      resourceLabel: string,
    ) => Promise<void>;
    autonomousPublishPolicyService?: AutonomousPublishPolicyService;
    logger: LoggerService;
    owner: string;
    postsService: PostsService;
    scheduleCanonicalPost: (
      input: ScheduleCanonicalPostInput,
    ) => Promise<AgentToolResult>;
  },
): Promise<AgentToolResult> {
  const postId = readOptionalString(params.postId);
  const scheduledAt = readOptionalString(params.scheduledAt);
  if (!postId || !scheduledAt) {
    return {
      creditsUsed: 0,
      error: 'postId and scheduledAt are required to schedule a post.',
      success: false,
    };
  }
  if (!STRICT_SCHEDULE_DATE_SCHEMA.safeParse(scheduledAt).success) {
    return {
      creditsUsed: 0,
      error:
        'scheduledAt must be a valid ISO 8601 date and time with an explicit UTC offset.',
      success: false,
    };
  }
  const scheduledDate = new Date(scheduledAt);
  if (scheduledDate.getTime() <= Date.now()) {
    return {
      creditsUsed: 0,
      error: 'scheduledAt must be in the future.',
      success: false,
    };
  }

  let groupId: string | undefined;
  try {
    const post = await deps.postsService.findOne({
      id: postId,
      organizationId: ctx.organizationId,
    });

    if (!post) {
      return {
        creditsUsed: 0,
        error: `Post ${postId} not found`,
        success: false,
      };
    }

    await deps.assertPublishingScope(
      ctx,
      readOptionalString(post.brandId),
      'scheduled post',
    );

    const resolvePolicy = () =>
      deps.autonomousPublishPolicyService?.resolveForPost({
        organizationId: ctx.organizationId,
        postId,
        publishAt: scheduledDate,
        strategyId: ctx.strategyId,
      });
    const policyDenied = (reason: string | undefined): AgentToolResult => ({
      creditsUsed: 0,
      success: false,
      error: reason ?? 'Publish policy unavailable.',
      data: { id: postId, requiredAction: 'approval' },
    });
    let preview: Awaited<ReturnType<typeof resolvePolicy>>;
    if (ctx.isProactive || ctx.strategyId) {
      preview = await resolvePolicy();
      if (!preview || preview.result.decision === AgentPublishDecision.DENIED)
        return policyDenied(preview?.result.reason);
    }

    groupId = readOptionalString(post.groupId);
    if (!groupId) {
      return {
        creditsUsed: 0,
        data: {
          id: postId,
          requiredAction: 'create_canonical_release',
        },
        error:
          'This legacy standalone draft cannot be scheduled safely. Open Posts and create a canonical release with an explicit platform and connected account.',
        nextActions: [
          {
            ctas: [{ href: APP_ROUTES.PUBLISHING.POSTS, label: 'Open posts' }],
            description:
              'Choose the destination and connected account in the canonical release composer before scheduling.',
            id: `schedule-legacy-post-${postId}`,
            title: 'Canonical release required',
            type: 'schedule_post_card',
          },
        ],
        success: false,
      };
    }

    const canonicalGroupId = groupId;
    const scheduleCanonical = () =>
      deps.scheduleCanonicalPost({
        ctx,
        groupId: canonicalGroupId,
        postId,
        scheduledAt: scheduledDate.toISOString(),
      });
    const brandId = readOptionalString(post.brandId);
    const approved = preview;
    if (!approved || !deps.autonomousPublishPolicyService || !brandId)
      return await scheduleCanonical();
    // The Policy's post caps are counted and the post scheduled under one lock.
    const { policy, scheduled } =
      await deps.autonomousPublishPolicyService.scheduleWithinPostCaps(
        { brandId, organizationId: ctx.organizationId },
        approved,
        async () => (await resolvePolicy()) ?? approved,
        scheduleCanonical,
      );
    return scheduled ?? policyDenied(policy.result.reason);
  } catch (error: unknown) {
    const validationError = readAgentScheduleValidationError(error);
    if (!validationError) {
      deps.logger.error(
        `Canonical schedule failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        deps.owner,
      );
    }
    return {
      creditsUsed: 0,
      data: { id: postId, ...(groupId ? { releaseId: groupId } : {}) },
      error: validationError ?? SAFE_AGENT_SCHEDULE_ERROR,
      nextActions: [
        {
          ctas: [
            { href: APP_ROUTES.PUBLISHING.POSTS, label: 'Review post setup' },
          ],
          description:
            'Verify the release brand, platform, connected account, and future schedule before retrying.',
          id: `schedule-post-failed-${postId}`,
          title: 'Scheduling needs attention',
          type: 'schedule_post_card',
        },
      ],
      success: false,
    };
  }
}

/**
 * The post text a tool call carries. `create_post` advertises it as `content`,
 * `textContent` and `caption`, and models use all three.
 */
export function readAgentPostText(
  params: Record<string, unknown>,
): string | undefined {
  const text = [params.caption, params.content, params.textContent].find(
    (value) => typeof value === 'string',
  );
  return typeof text === 'string' ? text.trim() : undefined;
}

/**
 * Edits an agent draft in place: text and title change when sent, media
 * changes only when `mediaUrls` is sent (an empty list removes it). A missing
 * or foreign draft fails, so an edit never leaves a second copy behind.
 */
const UNKNOWN_DRAFT_PLATFORM_ERROR =
  'Unknown platform. Name one network, such as linkedin, instagram or twitter.';

/** The network a draft is written for, known before an account is connected. */
function readDraftPlatform(
  params: Record<string, unknown>,
): { platform?: Platform } | { error: string } {
  const value = readOptionalString(params.platform);
  if (!value) return {};
  const platform = parsePlatform(value);
  return platform ? { platform } : { error: UNKNOWN_DRAFT_PLATFORM_ERROR };
}

const updateAgentDraft = traced(
  'updateAgentDraft',
  async (
    postsService: PostsService,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
    ingredientsService?: DraftMediaLookup,
    copyChecker?: DraftCopyChecker,
  ): Promise<AgentToolResult> => {
    const postId = readOptionalString(params.postId);
    const brandId = readOptionalString(params.brandId);
    if (!postId || !brandId) {
      return {
        creditsUsed: 0,
        error: 'Use the postId and brandId of the saved draft.',
        success: false,
      };
    }
    if (ctx.validatedScope && ctx.validatedScope.brandId !== brandId) {
      return {
        creditsUsed: 0,
        error: 'Use the brandId of the authorized draft.',
        success: false,
      };
    }
    const { organizationId, userId } = ctx;
    const text = readAgentPostText(params) || undefined;
    const title = readOptionalString(params.title);
    const firstComment = readDraftFirstComment(params);
    if (firstComment && 'error' in firstComment) {
      return { creditsUsed: 0, error: firstComment.error, success: false };
    }
    const network = readDraftPlatform(params);
    if ('error' in network) {
      return { creditsUsed: 0, error: network.error, success: false };
    }
    const isChangingMedia = Array.isArray(params.mediaUrls);
    const media = await resolveDraftMediaUrls({
      brandId,
      ingredients: ingredientsService,
      organizationId,
      params,
    });
    if (media.error !== undefined) {
      return { creditsUsed: 0, error: media.error, success: false };
    }
    // An empty list sent on purpose removes the media; a call that leaves
    // mediaUrls out leaves the media as it is.
    const isClearingMedia = isChangingMedia && media.ingredientIds.length === 0;
    if (
      text === undefined &&
      title === undefined &&
      !isChangingMedia &&
      !network.platform &&
      !firstComment
    ) {
      return {
        creditsUsed: 0,
        error:
          'Send content, title, platform, mediaUrls or firstComment to change on the draft. Use an empty mediaUrls list to remove its media.',
        success: false,
      };
    }

    const post = await postsService.patch(
      postId,
      {
        ...(text !== undefined ? { description: text } : {}),
        ...(title !== undefined ? { label: title } : {}),
        ...network,
        ...(isChangingMedia
          ? {
              category: isClearingMedia ? PostCategory.TEXT : media.category,
              ingredients: media.ingredientIds,
            }
          : {}),
      },
      [],
      { brandId, organizationId, userId },
    );
    const firstCommentId = firstComment
      ? await saveDraftFirstComment({
          brandId,
          comment: firstComment,
          ctx,
          parentId: postId,
          postsService,
          visibility: resolvePostVisibility(post.visibility),
        })
      : undefined;
    const brandCheck = await checkSavedDraftCopy({
      brandId,
      checker: copyChecker,
      ctx,
      params,
      postId,
      text: text ?? '',
    });
    const href = `${APP_ROUTES.PUBLISHING.POSTS}/${encodeURIComponent(postId)}`;
    return {
      creditsUsed: 0,
      data: {
        ...serializeAgentPost(post),
        ...(brandCheck ? { brandCheck } : {}),
        executionState: TargetExecutionState.DRAFT,
        ...(firstCommentId
          ? { firstComment: { id: firstCommentId, text: firstComment?.text } }
          : {}),
        href,
        ...(isChangingMedia
          ? {
              media: media.ingredientIds.map((assetId, order) => ({
                assetId,
                ingredientId: assetId,
                order,
              })),
            }
          : {}),
        title: post.label,
        visibility: post.visibility,
      },
      ...(text !== undefined
        ? {
            nextActions: [
              {
                id: `saved-post-${postId}`,
                type: 'content_preview_card',
                contentFormat: 'social_post',
                textContent: text,
                title: post.label || 'Draft saved',
                description: 'Draft updated. It is still unpublished.',
                ctas: [{ href, label: 'Open draft' }],
              },
            ],
          }
        : {}),
      success: true,
    };
  },
);

export async function createAgentTextDraft(
  postsService: PostsService,
  params: Record<string, unknown>,
  ctx: ToolExecutionContext,
  visibility: PostVisibility,
  ingredientsService?: DraftMediaLookup,
  copyChecker?: DraftCopyChecker,
  turboRunService?: TurboRunService,
  logger?: LoggerService,
): Promise<AgentToolResult> {
  if (Object.hasOwn(params, 'postId')) {
    return updateAgentDraft(
      postsService,
      params,
      ctx,
      ingredientsService,
      copyChecker,
    );
  }
  // A thread carries its validated brand; an MCP caller names it (#10071).
  const brandId =
    ctx.validatedScope?.brandId ?? readOptionalString(params.brandId);
  const media = await resolveDraftMediaUrls({
    brandId,
    ingredients: ingredientsService,
    organizationId: ctx.organizationId,
    params,
  });
  if (media.error !== undefined) {
    return { creditsUsed: 0, error: media.error, success: false };
  }
  const firstComment = readDraftFirstComment(params);
  if (firstComment && 'error' in firstComment) {
    return { creditsUsed: 0, error: firstComment.error, success: false };
  }
  const network = readDraftPlatform(params);
  if ('error' in network) {
    return { creditsUsed: 0, error: network.error, success: false };
  }
  const text = readAgentPostText(params) ?? '';
  if (!text && media.ingredientIds.length === 0) {
    return {
      creditsUsed: 0,
      error: 'A post draft needs text in content, or media to attach.',
      success: false,
    };
  }

  const title = readOptionalString(params.title) ?? text.substring(0, 100);
  const post = await postsService.create(
    {
      ...(ctx.runId ? { workflowExecutionId: ctx.runId } : {}),
      ...(ctx.strategyId ? { agentStrategyId: ctx.strategyId } : {}),
      agentContextSource: ctx.validatedScope?.source,
      agentContextVersion: ctx.validatedScope?.contextVersion,
      agentThreadId: ctx.validatedScope?.threadId,
      brandId,
      description: text,
      ingredients: media.ingredientIds,
      ...(media.category ? { category: media.category } : {}),
      label: title,
      organizationId: ctx.organizationId,
      ...network,
      source: 'agent',
      targetExecutionState: TargetExecutionState.DRAFT,
      userId: ctx.userId,
      visibility,
    } as unknown as CreatePostDto,
    undefined,
    {
      replacesDraftId: readOptionalString(params.draftPostId),
    },
  );

  const postId = String(post.id);
  const firstCommentId = firstComment
    ? await saveDraftFirstComment({
        brandId,
        comment: firstComment,
        ctx,
        parentId: postId,
        postsService,
        visibility,
      })
    : undefined;
  const brandCheck = await checkSavedDraftCopy({
    brandId,
    checker: copyChecker,
    ctx,
    params,
    postId,
    text,
  });
  const href = `${APP_ROUTES.PUBLISHING.POSTS}/${encodeURIComponent(postId)}`;
  const savedTitle = typeof post.label === 'string' ? post.label : title;
  const reviewTurboRunId = await handoffDraftToApprovals({
    brandId,
    caption: text,
    ctx,
    idempotencyKey: `agent-draft-review:${postId}`,
    ingredientId: media.ingredientIds[0],
    label: savedTitle,
    logger,
    platform: readOptionalString(params.platform),
    postId,
    turboRunService,
  });
  return {
    creditsUsed: 0,
    data: {
      id: postId,
      ...(reviewTurboRunId ? { reviewTurboRunId } : {}),
      ...(brandCheck ? { brandCheck } : {}),
      ...(firstCommentId
        ? { firstComment: { id: firstCommentId, text: firstComment?.text } }
        : {}),
      href,
      title: savedTitle,
      ...(brandId ? { brandId } : {}),
      ...(ctx.validatedScope
        ? {
            agentContextSource: ctx.validatedScope.source,
            agentContextVersion: ctx.validatedScope.contextVersion,
          }
        : {}),
      executionState: TargetExecutionState.DRAFT,
      ...(media.ingredientIds.length > 0
        ? {
            media: media.ingredientIds.map((assetId, order) => ({
              assetId,
              order,
            })),
          }
        : {}),
      visibility,
    },
    nextActions: [
      {
        id: `saved-post-${postId}`,
        type: 'content_preview_card',
        contentFormat: 'social_post',
        textContent: text,
        title: savedTitle || 'Draft saved',
        description: 'Saved as an unpublished draft.',
        ctas: [{ href, label: 'Open draft' }],
      },
    ],
    success: true,
  };
}

/**
 * The publish card shows the policy reason. When media forced or added to
 * the review, the reviewer must see why, even if an autonomy denial is the
 * headline reason.
 */
function withMediaReasons(
  reason: string,
  mediaReasons: readonly string[] | undefined,
): string {
  if (!mediaReasons?.length || reason.startsWith('Media review required')) {
    return reason;
  }
  return `${reason} Media review: ${mediaReasons.join(' ')}`;
}

export async function finishConfirmedPublish(input: {
  autoPublishPolicy: { policyId: string };
  baseContent: string;
  turboRunService?: TurboRunService;
  contentId: string;
  createdPlatforms: string[];
  ctx: ToolExecutionContext;
  effectiveScheduledAt: string | undefined;
  idempotencyKey: string;
  ingredientBrandId: string | undefined;
  mediaGate: {
    cardData: Awaited<
      ReturnType<typeof resolveAgentPublishMediaGate>
    >['cardData'];
  };
  postingSetId?: string;
  publishPolicy: {
    result: { mediaAssessmentReasons?: string[]; reason: string };
  };
  release: IReleaseGroup;
  requiresApproval: boolean;
  scheduledAt: string | undefined;
}): Promise<AgentToolResult> {
  const {
    autoPublishPolicy,
    baseContent,
    contentId,
    createdPlatforms,
    ctx,
    effectiveScheduledAt,
    idempotencyKey,
    ingredientBrandId,
    mediaGate,
    postingSetId,
    publishPolicy,
    release,
    requiresApproval,
    scheduledAt,
  } = input;
  const groupId = release.id;
  const postIds = (release.targets ?? []).map((target) => String(target.id));
  if (requiresApproval && ctx.isProactive) {
    if (!input.turboRunService || !ingredientBrandId) {
      throw new Error(
        'Agent review queue is unavailable. Drafts were retained.',
      );
    }
    await input.turboRunService.createManualReviewTurboRun(
      {
        brandId: ingredientBrandId,
        agentStrategyId: ctx.strategyId,
        items: (release.targets ?? []).map((target) => ({
          format: 'post',
          postId: String(target.id),
          platform: String(target.platform),
          caption: baseContent,
          ingredientId: contentId,
          workflowExecutionId: ctx.runId,
          scheduledDate: scheduledAt,
        })),
      },
      ctx.userId,
      ctx.organizationId,
      `agent-review:${idempotencyKey}`,
    );
  }
  const description = effectiveScheduledAt
    ? `Scheduled ${postIds.length} post${postIds.length === 1 ? '' : 's'} for ${createdPlatforms.join(', ')}.`
    : requiresApproval
      ? withMediaReasons(
          publishPolicy.result.reason,
          publishPolicy.result.mediaAssessmentReasons,
        )
      : `Queued ${postIds.length} post${postIds.length === 1 ? '' : 's'} for publishing on ${createdPlatforms.join(', ')}.`;

  return {
    creditsUsed: 0,
    data: {
      autoPublishPolicyId: autoPublishPolicy.policyId,
      contentId,
      createdPlatforms,
      ...mediaGate.cardData,
      ...(publishPolicy.result.mediaAssessmentReasons?.length
        ? {
            mediaAssessmentReasons: publishPolicy.result.mediaAssessmentReasons,
          }
        : {}),
      ...(postingSetId ? { postingSetId } : {}),
      postIds,
      ...(requiresApproval ? { requiredAction: 'approval' } : {}),
      scheduledAt,
      totalCreated: postIds.length,
    },
    nextActions: [
      {
        ctas: [
          { href: APP_ROUTES.PUBLISHING.POSTS, label: 'Open posts' },
          ...(postIds[0]
            ? [
                {
                  href: `${APP_ROUTES.ANALYTICS.POSTS}?postId=${postIds[0]}`,
                  label: 'Open analytics',
                },
              ]
            : []),
        ],
        description,
        id: requiresApproval
          ? `publish-approval-${groupId}`
          : `published-posts-${groupId}`,
        requiresConfirmation: requiresApproval,
        title: effectiveScheduledAt
          ? 'Posts scheduled'
          : requiresApproval
            ? 'Publish requires approval'
            : 'Posts queued',
        type: requiresApproval
          ? ('publish_post_card' as const)
          : ('content_preview_card' as const),
      },
    ],
    success: true,
  };
}

/**
 * The confirmed-in-thread fallback, tightened by the media assessment (#4881)
 * so a flagged asset is never auto-published through it either.
 */
export async function resolveConfirmedFallbackPolicy(
  params: {
    assetIds?: string[];
    ctx: ToolExecutionContext;
    targets: Array<{ platform: string }>;
  },
  service:
    | Pick<AutonomousPublishPolicyService, 'assessMediaForPolicy'>
    | undefined,
): Promise<PublishPolicy> {
  return fallbackConfirmedPublishPolicy(
    params.ctx,
    await service?.assessMediaForPolicy({
      assetIds: params.assetIds ?? [],
      organizationId: params.ctx.organizationId,
      platforms: params.targets.map((target) => target.platform),
    }),
  );
}

function fallbackConfirmedPublishPolicy(
  ctx: ToolExecutionContext,
  mediaAssessment?: AgentPublishMediaAssessment,
): {
  autonomyMode: AgentAutonomyMode;
  result: AgentPublishPolicyResult;
} {
  const confirmed = ctx.confirmationOrigin === 'thread-ui-action';
  const autonomyMode = confirmed
    ? AgentAutonomyMode.AUTO_PUBLISH
    : AgentAutonomyMode.SUPERVISED;
  return {
    autonomyMode,
    result: evaluateAgentPublishPolicy({
      autonomyMode,
      brandAllowsAutoPublish: confirmed,
      channelAllowsAutoPublish: confirmed,
      mediaAssessment,
    }),
  };
}

/** Parses a tool's `visibility` param; absent means public, invalid is undefined. */
export function parsePostVisibility(
  value: unknown,
): PostVisibility | undefined {
  const parsed = z
    .nativeEnum(PostVisibility)
    .safeParse(value ?? PostVisibility.PUBLIC);
  return parsed.success ? parsed.data : undefined;
}
