import {
  assertPlatformAvailable,
  withoutHiddenYoutube,
} from '@api/action-origin/youtube-app-only.policy';
import { AgentPublishAuditsService } from '@api/collections/agent-publish-audits/services/agent-publish-audits.service';
import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { AgentScopeContextService, SERVER_TOKENS } from '@api/index';
import { AgentPostTimeSuggestionService } from '@api/services/agent-orchestrator/tools/agent-post-time-suggestion.service';
import {
  linkExternalPublicationCredentialAction,
  recordExternalPublicationAction,
  scheduleCanonicalPostAction,
} from '@api/services/agent-orchestrator/tools/agent-publish-canonical-actions';
import {
  buildAgentPublishIdempotencyKey,
  findAgentCardRelease,
  resolveAgentPublishCardId,
} from '@api/services/agent-orchestrator/tools/agent-publish-card-release.util';
import { resolveConfirmedPublishTargets } from '@api/services/agent-orchestrator/tools/agent-publish-confirmed-targets.util';
import {
  authorizeAgentTextDraft,
  blockMcpCreatePost,
  isMcpActionOrigin,
  mcpDraftOnlyResult,
  readPublishContentId,
} from '@api/services/agent-orchestrator/tools/agent-publish-mcp-draft-only.util';
import { resolveAgentPublishMediaGate } from '@api/services/agent-orchestrator/tools/agent-publish-media-readiness.util';
import {
  createAgentTextDraft,
  createProactiveAgentTextPost,
  finishConfirmedPublish,
  parsePostVisibility,
  readAgentPostText,
  resolveConfirmedFallbackPolicy,
  scheduleAgentPost,
} from '@api/services/agent-orchestrator/tools/agent-publish-post-actions';
import {
  applyAgentTargetCaptions,
  readAgentChannelCaptions,
  readUnpostableAssetError,
  recommendAgentPublishTargets,
  resolveAgentTargetCaption,
} from '@api/services/agent-orchestrator/tools/agent-publish-recommendation.util';
import { assertAgentPublishingScope } from '@api/services/agent-orchestrator/tools/agent-publish-scope.util';
import {
  buildAgentPublishTargetProposals,
  collectInvalidTargetBlockers,
  formatTargetBlockersError,
  normalizePublishPlatforms,
  parseAgentPublishTargetPayloads,
  readCredentialId,
  readDomainPlatform,
  resolvePublishMediaKind,
  resolvePublishValidationMedia,
  toCanonicalChannelTarget,
} from '@api/services/agent-orchestrator/tools/agent-publish-target.util';
import { saveUnconnectedPublishDraft } from '@api/services/agent-orchestrator/tools/agent-publish-unconnected-draft.util';
import { AgentRepurposeToolHandler } from '@api/services/agent-orchestrator/tools/agent-repurpose-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { isMemberConfirmedInThread } from '@api/services/agent-orchestrator/tools/agent-tool-mutation-approval.util';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import {
  persistPendingToolConfirmation,
  verifyPendingToolConfirmation,
} from '@api/services/agent-orchestrator/tools/agent-tool-pending-confirmation.util';
import { AutonomousPublishPolicyService } from '@api/services/autonomous-publishing/autonomous-publish-policy.service';
import { BrandCopyCheckService } from '@api/services/brand-copy-check/brand-copy-check.service';
import { CacheService } from '@api/services/cache/cache.service';
import { ChannelVideoService } from '@api/services/channel-video/channel-video.service';
import { MediaReadinessService } from '@api/services/media-readiness/media-readiness.service';
import { TurboRunService } from '@api/services/turbo-run/turbo-run.service';
import {
  AgentAutonomyMode,
  AgentPublishDecision,
  CredentialPlatform,
  PostVisibility,
  ReleaseStatus,
} from '@genfeedai/contracts';
import { evaluateAgentAutoPublishPolicies } from '@genfeedai/contracts/api-types/contracts/agent-auto-publish.contract';
import { type AgentPublishPolicyResult } from '@genfeedai/contracts/api-types/contracts/agent-publish-policy.contract';
import {
  type AgentPublishCardInput,
  type AgentToolResult,
  type AgentUiActionOf,
  type PublishConfirmedContentInput,
  type ScheduleCanonicalPostInput,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Optional,
} from '@nestjs/common';

type IngredientsServiceLike = Pick<IngredientsService, 'findOne'>;

type CredentialsServiceLike = Pick<CredentialsService, 'find'>;
/**
 * Agent publishing tools: confirmed content publish, schedule, create_post, schedule_post.
 * Extracted/extended from AgentToolExecutorService per #519/#520.
 */
@Traced()
@Injectable()
export class AgentPublishToolHandler {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly postGroupsService: PostGroupsService,
    private readonly postsService: PostsService,
    private readonly loggerService: LoggerService,
    @Optional()
    @Inject(IngredientsService)
    private readonly ingredientsService?: IngredientsServiceLike,
    @Optional()
    @Inject(SERVER_TOKENS.credentials)
    private readonly credentialsService?: CredentialsServiceLike,
    @Optional()
    private readonly agentScopeContextService?: AgentScopeContextService,
    @Optional()
    private readonly repurposeHandler?: AgentRepurposeToolHandler,
    @Optional()
    private readonly agentPublishAuditsService?: AgentPublishAuditsService,
    @Optional()
    @Inject(CacheService)
    private readonly cacheService?: CacheService,
    @Optional()
    @Inject(MediaReadinessService)
    private readonly mediaReadinessService?: MediaReadinessService,
    @Optional()
    private readonly autonomousPublishPolicyService?: AutonomousPublishPolicyService,
    @Optional()
    private readonly turboRunService?: TurboRunService,
    @Optional()
    private readonly brandCopyCheckService?: BrandCopyCheckService,
    @Optional()
    private readonly channelVideoService?: ChannelVideoService,
    @Optional()
    private readonly timeSuggestionService?: AgentPostTimeSuggestionService,
  ) {}

  async recordExternalPublication(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    return recordExternalPublicationAction(
      this.postsService,
      params,
      ctx,
      this.agentScopeContextService,
    );
  }

  async linkExternalPublicationCredential(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    return linkExternalPublicationCredentialAction(
      this.postsService,
      params,
      ctx,
      this.agentScopeContextService,
    );
  }

  async scheduleCanonicalPost(
    input: ScheduleCanonicalPostInput,
  ): Promise<AgentToolResult> {
    return scheduleCanonicalPostAction(this.postGroupsService, input);
  }

  async publishConfirmedContent(
    input: PublishConfirmedContentInput,
  ): Promise<AgentToolResult> {
    const {
      caption,
      contentId,
      credentials,
      ctx,
      ingredient,
      platforms,
      postingSetId,
      scheduledAt,
      sourceActionId,
      targets: requestedTargets,
      timezone,
      visibility,
    } = input;

    if (credentials.length === 0) {
      return {
        creditsUsed: 0,
        error:
          'No connected social accounts are available for the selected platforms.',
        success: false,
      };
    }
    const credentialsById = new Map(
      credentials.flatMap((credential) => {
        const credentialId = readCredentialId(credential.id);
        return credentialId ? [[credentialId, credential] as const] : [];
      }),
    );
    const resolvedTargets = resolveConfirmedPublishTargets({
      credentials,
      credentialsById,
      requestedTargets,
      visibility,
    });
    if ('error' in resolvedTargets) {
      return resolvedTargets.error;
    }

    const createdPlatforms = Array.from(
      new Set(resolvedTargets.targets.map((target) => String(target.platform))),
    );
    const missingPlatforms = platforms.filter(
      (platform) => !createdPlatforms.includes(platform),
    );
    if (missingPlatforms.length > 0) {
      return {
        creditsUsed: 0,
        data: {
          availablePlatforms: createdPlatforms,
          contentId,
          missingPlatforms,
        },
        error: `Missing connected accounts for: ${missingPlatforms.join(', ')}.`,
        success: false,
      };
    }

    const baseContent = this.resolvePublishBaseContent(caption, ingredient);
    const media = resolvePublishValidationMedia(ingredient, contentId);
    const publishMode = scheduledAt ? 'scheduled' : 'publish_now';
    const targetsWithCaptions = applyAgentTargetCaptions(
      resolvedTargets.payloads,
      { caption: baseContent, channelCaptions: input.channelCaptions },
    );
    const invalidTargets = collectInvalidTargetBlockers({
      caption: baseContent,
      media,
      publishMode,
      targets: targetsWithCaptions,
      visibility,
    });
    if (invalidTargets.length > 0) {
      return {
        creditsUsed: 0,
        data: {
          contentId,
          targetBlockers: invalidTargets,
        },
        error: formatTargetBlockersError(invalidTargets),
        success: false,
      };
    }

    const mediaGate = await resolveAgentPublishMediaGate({
      contentId,
      converter: this.channelVideoService,
      gate: this.mediaReadinessService,
      media,
      organizationId: ctx.organizationId,
      targets: resolvedTargets.targets,
    });
    if (mediaGate.blockedResult) {
      return mediaGate.blockedResult;
    }

    const ingredientBrandId = readOptionalString(ingredient.brandId);
    const publishPolicy = await this.resolvePublishPolicy({
      assetIds: mediaGate.assetIds,
      brandId: ingredientBrandId,
      caption: baseContent,
      scheduledAt,
      targets: resolvedTargets.targets,
      credentialsById,
      ctx,
    });
    const requiresApproval =
      publishPolicy.result.decision === AgentPublishDecision.DENIED;
    const maySchedule =
      !requiresApproval || ctx.confirmationOrigin === 'thread-ui-action';
    const effectiveScheduledAt = maySchedule ? scheduledAt : undefined;
    const autoPublishPolicy = evaluateAgentAutoPublishPolicies({
      autonomyMode: ctx.autonomyMode,
      brandAutoPublishEnabled: ctx.confirmationOrigin === 'thread-ui-action',
      channels: createdPlatforms,
    });

    const canonicalTargets = resolvedTargets.targets.map((target, order) =>
      toCanonicalChannelTarget({
        attachments: targetsWithCaptions[order]?.attachments,
        caption: targetsWithCaptions[order]?.caption,
        credentialId: target.credentialId,
        order,
        platform: target.platform,
        scheduledAt: maySchedule
          ? (targetsWithCaptions[order]?.scheduledAt ?? effectiveScheduledAt)
          : undefined,
        settings: {
          ...(targetsWithCaptions[order]?.settings ?? {}),
          ...(postingSetId ? { postingSetId } : {}),
          autoPublishPolicyId: autoPublishPolicy.policyId,
        },
        timezone: targetsWithCaptions[order]?.timezone ?? timezone,
        visibility: targetsWithCaptions[order]?.visibility ?? visibility,
      }),
    );

    const idempotencyKey = buildAgentPublishIdempotencyKey(ctx, {
      baseContent,
      contentId,
      platforms,
      scheduledAt,
      sourceActionId,
      targets: targetsWithCaptions,
      visibility,
    });
    const mediaKind = resolvePublishMediaKind(ingredient.category);
    const shouldPublishNow =
      !scheduledAt &&
      publishPolicy.result.decision === AgentPublishDecision.PERMITTED;
    const release = await this.postGroupsService.create(
      ctx.organizationId,
      ctx.userId,
      {
        baseContent,
        brandId: ingredientBrandId,
        idempotencyKey,
        media: [
          {
            assetId: contentId,
            ...(mediaKind ? { kind: mediaKind } : {}),
          },
        ],
        ...(postingSetId ? { postingSetId } : {}),
        ...(effectiveScheduledAt
          ? {
              scheduledDate: effectiveScheduledAt,
              status: ReleaseStatus.SCHEDULED,
            }
          : { status: ReleaseStatus.DRAFT }),
        targets: canonicalTargets,
        timezone: timezone ?? 'UTC',
        title: baseContent.slice(0, 100),
      },
      idempotencyKey,
      {
        agentContextSource: ctx.validatedScope?.source,
        agentContextVersion: ctx.validatedScope?.contextVersion,
        workflowExecutionId: ctx.runId,
        agentStrategyId: ctx.strategyId,
        agentThreadId: ctx.validatedScope?.threadId,
        autoPublishPolicyId: autoPublishPolicy.policyId,
        ...(postingSetId ? { postingSetId } : {}),
        source: 'agent',
        sourceActionId,
      },
    );
    await this.writePublishAudit({
      brandId: ingredientBrandId ?? null,
      channels: createdPlatforms,
      ctx,
      policy: publishPolicy,
      postGroupId: release.id,
    });
    return finishConfirmedPublish({
      autoPublishPolicy,
      baseContent,
      turboRunService: this.turboRunService,
      contentId,
      createdPlatforms,
      ctx,
      effectiveScheduledAt,
      idempotencyKey,
      ingredientBrandId,
      mediaGate,
      postGroupsService: this.postGroupsService,
      postingSetId,
      publishPolicy,
      release,
      requiresApproval,
      scheduledAt,
      shouldPublishNow,
    });
  }

  private isCredentialConnected(credential: unknown): boolean {
    if (!credential || typeof credential !== 'object') {
      return false;
    }
    const record = credential as Record<string, unknown>;
    if (typeof record.isConnected === 'boolean') {
      return record.isConnected;
    }
    return true;
  }

  private async resolvePublishPolicy(params: {
    assetIds?: string[];
    brandId?: string;
    caption?: string;
    scheduledAt?: string;
    targets: Array<{ credentialId: string; platform: string }>;
    /** Given outright, or derived from each target's credential connection. */
    channelAllowsAutoPublish?: boolean;
    credentialsById?: ReadonlyMap<string, unknown>;
    ctx: ToolExecutionContext;
  }): Promise<{
    autonomyMode: AgentAutonomyMode;
    result: AgentPublishPolicyResult;
  }> {
    const service = this.autonomousPublishPolicyService;
    const brandId = params.brandId;
    const channelAllowsAutoPublish =
      params.channelAllowsAutoPublish ??
      params.targets.every((target) =>
        this.isCredentialConnected(
          params.credentialsById?.get(target.credentialId),
        ),
      );
    if (service && brandId && params.targets.length) {
      const policies = await Promise.all(
        params.targets.map((target) =>
          service.resolveForTarget({
            assetIds: params.assetIds,
            caption: params.caption,
            publishAt: params.scheduledAt
              ? new Date(params.scheduledAt)
              : undefined,
            organizationId: params.ctx.organizationId,
            brandId,
            strategyId: params.ctx.strategyId,
            platform: String(target.platform),
            credentialId: target.credentialId,
            channelAllowsAutoPublish,
            isMemberApproved: isMemberConfirmedInThread(params.ctx),
          }),
        ),
      );
      const resolved =
        policies.find(
          (policy) => policy.result.decision === AgentPublishDecision.DENIED,
        ) ?? policies[0];
      if (resolved) return resolved;
    }
    return resolveConfirmedFallbackPolicy(params, service);
  }

  private async writePublishAudit(params: {
    brandId: string | null;
    channels: string[];
    ctx: ToolExecutionContext;
    policy: {
      autonomyMode: AgentAutonomyMode;
      result: AgentPublishPolicyResult;
    };
    postGroupId: string;
  }): Promise<void> {
    if (!this.agentPublishAuditsService) {
      return;
    }
    await this.agentPublishAuditsService.createAudit({
      workflowExecutionId: params.ctx.runId ?? null,
      agentStrategyId: params.ctx.strategyId ?? null,
      agentThreadId: params.ctx.validatedScope?.threadId ?? null,
      autonomyMode: params.policy.autonomyMode,
      brandId: params.brandId,
      channel: params.channels.join(',') || null,
      decision: params.policy.result.decision,
      organizationId: params.ctx.organizationId,
      policyName: params.policy.result.policyName,
      postGroupId: params.postGroupId,
      reason: params.policy.result.reason,
      userId: params.ctx.userId,
    });
  }

  private resolvePublishBaseContent(
    caption: string | undefined,
    ingredient: Record<string, unknown>,
  ): string {
    const candidates = [
      caption,
      readOptionalString(ingredient.label),
      readOptionalString(ingredient.description),
      readOptionalString(ingredient.assetLabel),
      readOptionalString(ingredient.generationPrompt),
    ];
    const resolved = candidates.find((candidate) => Boolean(candidate?.trim()));
    if (resolved) {
      return resolved.trim();
    }

    const category = readOptionalString(ingredient.category) ?? 'content';
    return `Selected ${category} asset`;
  }

  private readPublishRequest(params: Record<string, unknown>): {
    caption: string | undefined;
    channelCaptions: ReturnType<typeof readAgentChannelCaptions>;
    platforms: string[];
    requestedScheduledAt: string | undefined;
    requestedTargets: ReturnType<typeof parseAgentPublishTargetPayloads>;
  } {
    const caption = readAgentPostText(params);
    const requestedTargets = parseAgentPublishTargetPayloads(params.targets);
    const platforms = normalizePublishPlatforms(
      requestedTargets.length > 0
        ? requestedTargets.map((target) => target.platform)
        : Array.isArray(params.platforms)
          ? params.platforms
          : typeof params.platform === 'string'
            ? [params.platform]
            : [],
    );
    const requestedScheduledAt =
      typeof params.scheduledAt === 'string' && params.scheduledAt.trim()
        ? params.scheduledAt.trim()
        : undefined;
    return {
      caption,
      channelCaptions: readAgentChannelCaptions(params.channelCaptions),
      platforms,
      requestedScheduledAt,
      requestedTargets,
    };
  }

  private readPublishCardInput(
    params: Record<string, unknown>,
    contentId: string,
    visibility: PostVisibility,
  ): AgentPublishCardInput {
    const request = this.readPublishRequest(params);
    return {
      caption: request.caption,
      channelCaptions: request.channelCaptions,
      contentId,
      isTimeSuggested:
        params.suggestTime === true && !request.requestedScheduledAt,
      platforms: request.platforms,
      scheduledAt: request.requestedScheduledAt,
      targets: request.requestedTargets,
      timezone: readOptionalString(params.timezone),
      visibility,
    };
  }

  /**
   * What a confirmed card returns without making a post: a refusal when no such
   * card was offered, or the post it already made. `undefined` lets it publish.
   */
  private async settlePublishCard(
    sourceActionId: string,
    contentId: string,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult | undefined> {
    if (!this.cacheService) {
      throw new InternalServerErrorException(
        'Publish confirmation persistence is unavailable.',
      );
    }
    const isVerifiedConfirmation = await verifyPendingToolConfirmation(
      this.cacheService,
      {
        organizationId: ctx.organizationId,
        sourceActionId,
        threadId: ctx.threadId ?? '',
        toolName: 'create_post',
      },
    );
    if (isVerifiedConfirmation) {
      return findAgentCardRelease(this.postGroupsService, {
        contentId,
        organizationId: ctx.organizationId,
        sourceActionId,
      });
    }

    return {
      creditsUsed: 0,
      error: 'sourceActionId does not match a persisted publish card.',
      success: false,
    };
  }

  private async resolveIngredientForContent(
    contentId: string,
    organizationId: string,
  ): Promise<Record<string, unknown> | null> {
    if (!this.ingredientsService || !contentId) {
      return null;
    }

    return (await this.ingredientsService.findOne({
      id: contentId,
      organizationId: organizationId,
    })) as unknown as Record<string, unknown> | null;
  }

  private async resolveBrandCredentials(params: {
    brandId: unknown;
    organizationId: string;
    platforms?: string[];
  }): Promise<Array<Record<string, unknown>>> {
    if (!this.credentialsService || !params.brandId) {
      return [];
    }

    const filter: Record<string, unknown> = {
      brandId: String(params.brandId),
      isConnected: true,
      isDeleted: false,
      organizationId: params.organizationId,
    };

    if (params.platforms && params.platforms.length > 0) {
      filter.platform = { in: params.platforms };
    }

    const credentials = (await this.credentialsService.find(
      filter,
    )) as unknown as Array<Record<string, unknown>>;
    // A turn started outside the app never gets a YouTube target to offer.
    return withoutHiddenYoutube(
      credentials,
      (credential) => credential.platform,
    );
  }

  async buildPublishCardResult(
    params: AgentPublishCardInput,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const ingredient = await this.resolveIngredientForContent(
      params.contentId,
      ctx.organizationId,
    );

    if (!ingredient) {
      return {
        creditsUsed: 0,
        error: `Content ${params.contentId} not found`,
        success: false,
      };
    }

    await this.assertPublishingScope(
      ctx,
      readOptionalString(ingredient.brandId),
      'selected content',
    );
    const unpostableError = readUnpostableAssetError(ingredient);
    if (unpostableError) {
      return { creditsUsed: 0, error: unpostableError, success: false };
    }

    const requestedPlatforms = params.platforms ?? [];
    for (const platform of requestedPlatforms) {
      assertPlatformAvailable(platform);
    }
    const credentials = await this.resolveBrandCredentials({
      brandId: ingredient.brandId,
      organizationId: ctx.organizationId,
    });
    const availablePlatforms = Array.from(
      new Set(
        credentials
          .map((credential) => readDomainPlatform(credential.platform))
          .filter((platform): platform is CredentialPlatform =>
            Boolean(platform),
          ),
      ),
    );

    if (availablePlatforms.length === 0) {
      return {
        creditsUsed: 0,
        data: { hasConnectedChannel: false },
        error: 'No connected social accounts are available for this content.',
        success: false,
      };
    }

    const defaultPlatforms =
      requestedPlatforms.length > 0
        ? availablePlatforms.filter((platform) =>
            requestedPlatforms.includes(platform),
          )
        : availablePlatforms;

    if (requestedPlatforms.length > 0 && defaultPlatforms.length === 0) {
      return {
        creditsUsed: 0,
        error:
          'None of the requested platforms have connected accounts for this content.',
        success: false,
      };
    }

    const proposals = buildAgentPublishTargetProposals({
      credentials,
      defaultPlatforms,
      media: resolvePublishValidationMedia(ingredient, params.contentId),
      publishMode:
        params.scheduledAt || params.isTimeSuggested
          ? 'scheduled'
          : 'publish_now',
      resolveCaption: (target) => resolveAgentTargetCaption(target, params),
      visibility: params.visibility,
    });
    // Channels the person named stay selected, with what blocks them shown.
    const targets =
      requestedPlatforms.length > 0
        ? proposals
        : recommendAgentPublishTargets(proposals);
    const selectedTargets = targets.filter((target) => target.isSelected);
    const timeSuggestion = params.isTimeSuggested
      ? await this.timeSuggestionService?.suggest({
          brandId: readOptionalString(ingredient.brandId),
          channels: selectedTargets.length > 0 ? selectedTargets : targets,
          organizationId: ctx.organizationId,
          timezone: params.timezone,
        })
      : undefined;
    const scheduledAt = params.scheduledAt ?? timeSuggestion?.scheduledAt;

    if (!this.cacheService) {
      throw new InternalServerErrorException(
        'Publish confirmation persistence is unavailable.',
      );
    }
    const sourceActionId = await resolveAgentPublishCardId(
      this.postGroupsService,
      {
        contentId: params.contentId,
        organizationId: ctx.organizationId,
        platforms: requestedPlatforms,
        scheduledAt: params.scheduledAt,
        threadId: ctx.threadId,
        userId: ctx.userId,
      },
    );
    await persistPendingToolConfirmation(this.cacheService, {
      organizationId: ctx.organizationId,
      sourceActionId,
      threadId: ctx.threadId ?? '',
      toolName: 'create_post',
    });

    const card: AgentUiActionOf<'publish_post_card'> = {
      contentId: params.contentId,
      data: { availablePlatforms },
      description: scheduledAt
        ? 'Review the caption, schedule, and platforms before confirming.'
        : 'Review the caption and platforms before confirming.',
      id: sourceActionId,
      platforms: Array.from(
        new Set(selectedTargets.map((target) => target.platform)),
      ),
      requiresConfirmation: true,
      scheduledAt,
      targets,
      textContent: params.caption,
      ...(timeSuggestion ? { timeSuggestion } : {}),
      title: scheduledAt
        ? 'Schedule selected content'
        : 'Publish selected content',
      type: 'publish_post_card',
      visibility: params.visibility,
    };
    return {
      creditsUsed: 0,
      data: {
        availablePlatforms,
        contentId: params.contentId,
        ...(scheduledAt ? { scheduledAt } : {}),
        ...(timeSuggestion ? { timeSuggestion } : {}),
      },
      nextActions: [card],
      success: true,
    };
  }

  /** Shows the publish card, or saves a draft when no channel is connected. */
  private async offerPublishCard(
    card: AgentPublishCardInput,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const result = await this.buildPublishCardResult(card, ctx);
    if (result.data?.hasConnectedChannel !== false) {
      return result;
    }
    return saveUnconnectedPublishDraft({
      card,
      ctx,
      postsService: this.postsService,
      saveDraft: (draft) =>
        createAgentTextDraft(
          this.postsService,
          draft,
          ctx,
          card.visibility,
          this.ingredientsService,
          this.brandCopyCheckService,
          this.turboRunService,
          this.loggerService,
        ),
    });
  }

  private assertPublishingScope(
    ctx: ToolExecutionContext,
    resourceBrandId: string | undefined,
    resourceLabel: string,
  ): Promise<void> {
    return assertAgentPublishingScope(
      this.agentScopeContextService,
      ctx,
      resourceBrandId,
      resourceLabel,
    );
  }
  async preparePost(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (isMcpActionOrigin()) return mcpDraftOnlyResult();
    const visibility = parsePostVisibility(params.visibility);
    const contentId = readPublishContentId(params);
    if (!visibility || !contentId) {
      return {
        creditsUsed: 0,
        success: false,
        error:
          'Valid content and visibility are required to prepare publishing.',
      };
    }
    const card = this.readPublishCardInput(params, contentId, visibility);
    if (
      card.scheduledAt &&
      Number.isNaN(new Date(card.scheduledAt).getTime())
    ) {
      return {
        creditsUsed: 0,
        success: false,
        error: 'scheduledAt must be a valid date and time.',
      };
    }
    return this.offerPublishCard(card, ctx);
  }

  async createPost(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const mcpBlock = blockMcpCreatePost(params);
    if (mcpBlock) return mcpBlock;
    const visibility = parsePostVisibility(params.visibility);
    if (!visibility) {
      return {
        creditsUsed: 0,
        error: 'visibility must be public, private, or unlisted.',
        success: false,
      };
    }
    const contentId = readPublishContentId(params);
    if (contentId) {
      const {
        caption,
        channelCaptions,
        platforms,
        requestedScheduledAt,
        requestedTargets,
      } = this.readPublishRequest(params);
      for (const platform of platforms) assertPlatformAvailable(platform);
      const scheduledDate = requestedScheduledAt
        ? new Date(requestedScheduledAt)
        : undefined;
      if (scheduledDate && Number.isNaN(scheduledDate.getTime())) {
        return {
          creditsUsed: 0,
          error: 'scheduledAt must be a valid date and time.',
          success: false,
        };
      }
      // Only the card-button resume sets `ctx.confirmationOrigin`. Model `confirmed` is stripped upstream.
      const isCardConfirmed = ctx.confirmationOrigin === 'thread-ui-action';
      if (!isCardConfirmed && !ctx.isProactive) {
        const policy = evaluateAgentAutoPublishPolicies({
          autonomyMode: ctx.autonomyMode,
          brandAutoPublishEnabled: false,
          channels: platforms,
        });
        if (!policy.isPermitted) {
          return this.offerPublishCard(
            this.readPublishCardInput(params, contentId, visibility),
            ctx,
          );
        }
      }
      const scheduledAt = scheduledDate?.toISOString();

      const ingredient = await this.resolveIngredientForContent(
        contentId,
        ctx.organizationId,
      );

      if (!ingredient) {
        return {
          creditsUsed: 0,
          error: `Content ${contentId} not found`,
          success: false,
        };
      }

      const brandId = readOptionalString(ingredient.brandId);
      await this.assertPublishingScope(ctx, brandId, 'selected content');
      const unpostableError = readUnpostableAssetError(ingredient);
      if (unpostableError) {
        return { creditsUsed: 0, error: unpostableError, success: false };
      }

      if (platforms.length === 0) {
        return {
          creditsUsed: 0,
          error: 'At least one platform is required to publish content.',
          success: false,
        };
      }

      const credentials = await this.resolveBrandCredentials({
        brandId,
        organizationId: ctx.organizationId,
        platforms,
      });
      const sourceActionId =
        readOptionalString(params.sourceActionId) ??
        (ctx.isProactive && ctx.runId
          ? `agent:${ctx.runId}:${contentId}`
          : undefined);
      if (!sourceActionId) {
        return {
          creditsUsed: 0,
          error:
            'sourceActionId is required to publish confirmed content safely.',
          success: false,
        };
      }
      if (isCardConfirmed) {
        const settled = await this.settlePublishCard(
          sourceActionId,
          contentId,
          ctx,
        );
        if (settled) {
          return settled;
        }
      }

      const postingSetId = readOptionalString(params.postingSetId);
      const timezone = readOptionalString(params.timezone);
      return this.publishConfirmedContent({
        caption,
        channelCaptions,
        contentId,
        credentials,
        ctx,
        ingredient,
        platforms,
        ...(postingSetId ? { postingSetId } : {}),
        scheduledAt,
        sourceActionId,
        ...(requestedTargets.length > 0 ? { targets: requestedTargets } : {}),
        ...(timezone ? { timezone } : {}),
        visibility,
      });
    }

    await authorizeAgentTextDraft(this.agentScopeContextService, params, ctx);

    if (ctx.isProactive && !Object.hasOwn(params, 'postId'))
      return createProactiveAgentTextPost(params, ctx, visibility, {
        turboRunService: this.turboRunService,
        postGroupsService: this.postGroupsService,
        readPublishRequest: (value) => this.readPublishRequest(value),
        resolveBrandCredentials: (value) => this.resolveBrandCredentials(value),
        resolvePublishPolicy: (value) => this.resolvePublishPolicy(value),
        writePublishAudit: (value) => this.writePublishAudit(value),
      });

    return createAgentTextDraft(
      this.postsService,
      params,
      ctx,
      visibility,
      this.ingredientsService,
      this.brandCopyCheckService,
      this.turboRunService,
      this.loggerService,
    );
  }

  async schedulePost(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    return scheduleAgentPost(params, ctx, {
      assertPublishingScope: (context, brandId, label) =>
        this.assertPublishingScope(context, brandId, label),
      autonomousPublishPolicyService: this.autonomousPublishPolicyService,
      logger: this.loggerService,
      owner: this.constructorName,
      postsService: this.postsService,
      scheduleCanonicalPost: (input) => this.scheduleCanonicalPost(input),
    });
  }

  /** Repurpose an existing post, or an imported own-account post, into a draft. */
  repurposePost(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!this.repurposeHandler) {
      return Promise.resolve({
        creditsUsed: 0,
        error: 'Post repurposing is not available on this deployment.',
        success: false,
      });
    }
    return this.repurposeHandler.repurposePost(params, ctx);
  }

  /** Translate an existing post or thread into one draft per language. */
  translatePost(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!this.repurposeHandler) {
      return Promise.resolve({
        creditsUsed: 0,
        error: 'Post translation is not available on this deployment.',
        success: false,
      });
    }
    return this.repurposeHandler.translatePost(params, ctx);
  }
}
