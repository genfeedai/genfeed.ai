import { createHash, randomUUID } from 'node:crypto';
import { AgentPublishAuditsService } from '@api/collections/agent-publish-audits/services/agent-publish-audits.service';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import { PostRepurposeService } from '@api/collections/posts/services/post-repurpose.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import {
  SourcePostLibraryService,
  SourcePostMediaPendingError,
} from '@api/collections/source-posts/services/source-post-library.service';
import { AgentScopeContextService, SERVER_TOKENS } from '@api/index';
import {
  linkExternalPublicationCredentialAction,
  recordExternalPublicationAction,
  scheduleCanonicalPostAction,
} from '@api/services/agent-orchestrator/tools/agent-publish-canonical-actions';
import { resolveConfirmedPublishTargets } from '@api/services/agent-orchestrator/tools/agent-publish-confirmed-targets.util';
import {
  authorizeAgentTextDraft,
  authorizeSourceDraft,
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
import { readRepurposeErrorDetail } from '@api/services/agent-orchestrator/tools/agent-repurpose-error.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import {
  persistPendingToolConfirmation,
  verifyPendingToolConfirmation,
} from '@api/services/agent-orchestrator/tools/agent-tool-pending-confirmation.util';
import { AutonomousPublishPolicyService } from '@api/services/autonomous-publishing/autonomous-publish-policy.service';
import { BrandCopyCheckService } from '@api/services/brand-copy-check/brand-copy-check.service';
import { CacheService } from '@api/services/cache/cache.service';
import { MediaReadinessService } from '@api/services/media-readiness/media-readiness.service';
import { TurboRunService } from '@api/services/turbo-run/turbo-run.service';
import {
  ActivitySource,
  AgentAutonomyMode,
  AgentPublishDecision,
  CredentialPlatform,
  PostRepurposeMode,
  PostStatus,
  PostVisibility,
  parsePlatform,
  ReleaseStatus,
} from '@genfeedai/contracts';
import { evaluateAgentAutoPublishPolicies } from '@genfeedai/contracts/api-types/contracts/agent-auto-publish.contract';
import { type AgentPublishPolicyResult } from '@genfeedai/contracts/api-types/contracts/agent-publish-policy.contract';
import { TURBO_RUN_CAPTION_BASE_CREDITS } from '@genfeedai/contracts/constants';
import {
  type AgentPublishIdempotencyInput,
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
    private readonly postRepurposeService?: PostRepurposeService,
    @Optional()
    private readonly creditsUtilsService?: CreditsUtilsService,
    @Optional()
    _agentStrategiesService?: AgentStrategiesService,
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
    private readonly sourcePostLibraryService?: SourcePostLibraryService,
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
    const targetsWithCaptions = resolvedTargets.payloads.map((target) => ({
      ...target,
      caption: target.caption ?? baseContent,
    }));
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
      gate: this.mediaReadinessService,
      media,
      organizationId: ctx.organizationId,
      platforms: createdPlatforms,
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

    const idempotencyKey = this.buildIdempotencyKey({
      baseContent,
      contentId,
      organizationId: ctx.organizationId,
      platforms,
      scheduledAt,
      sourceActionId,
      targets: targetsWithCaptions,
      threadId: ctx.threadId,
      userId: ctx.userId,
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
      missingPlatforms,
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

  private buildIdempotencyKey(input: AgentPublishIdempotencyInput): string {
    const digest = createHash('sha256')
      .update(
        JSON.stringify({
          ...input,
          platforms: [...input.platforms].sort(),
        }),
      )
      .digest('hex');
    return `agent-publish:${digest}`;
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
    return { caption, platforms, requestedScheduledAt, requestedTargets };
  }

  /** Verifies persisted confirmation only for resumed publish cards. */
  private async rejectUnverifiedPublishCard(
    sourceActionId: string,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult | null> {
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
      return null;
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

    return (await this.credentialsService.find(filter)) as unknown as Array<
      Record<string, unknown>
    >;
  }

  private buildPublishPostCard(params: {
    availablePlatforms: string[];
    contentId: string;
    defaultCaption?: string;
    defaultPlatforms?: string[];
    description: string;
    scheduledAt?: string;
    sourceActionId: string;
    targets: AgentUiActionOf<'publish_post_card'>['targets'];
    title: string;
    visibility: PostVisibility;
  }): AgentUiActionOf<'publish_post_card'> {
    const selectedPlatforms =
      params.defaultPlatforms && params.defaultPlatforms.length > 0
        ? params.defaultPlatforms.filter((platform) =>
            params.availablePlatforms.includes(platform),
          )
        : params.availablePlatforms;

    return {
      contentId: params.contentId,
      data: {
        availablePlatforms: params.availablePlatforms,
      },
      description: params.description,
      id: params.sourceActionId,
      platforms: selectedPlatforms,
      requiresConfirmation: true,
      scheduledAt: params.scheduledAt,
      targets: params.targets,
      textContent: params.defaultCaption,
      title: params.title,
      type: 'publish_post_card' as const,
      visibility: params.visibility,
    };
  }

  async buildPublishCardResult(
    params: {
      caption?: string;
      contentId: string;
      platforms?: string[];
      scheduledAt?: string;
      visibility: PostVisibility;
    },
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

    const requestedPlatforms = params.platforms ?? [];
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

    const media = resolvePublishValidationMedia(ingredient, params.contentId);
    const targets = buildAgentPublishTargetProposals({
      caption: params.caption,
      credentials,
      defaultPlatforms,
      media,
      publishMode: params.scheduledAt ? 'scheduled' : 'publish_now',
      visibility: params.visibility,
    });

    if (!this.cacheService) {
      throw new InternalServerErrorException(
        'Publish confirmation persistence is unavailable.',
      );
    }
    const sourceActionId = `publish-post-${randomUUID()}`;
    await persistPendingToolConfirmation(this.cacheService, {
      organizationId: ctx.organizationId,
      sourceActionId,
      threadId: ctx.threadId ?? '',
      toolName: 'create_post',
    });

    return {
      creditsUsed: 0,
      data: {
        availablePlatforms,
        contentId: params.contentId,
      },
      nextActions: [
        this.buildPublishPostCard({
          availablePlatforms,
          contentId: params.contentId,
          defaultCaption: params.caption,
          defaultPlatforms,
          description:
            params.scheduledAt != null
              ? 'Review the caption, schedule, and platforms before confirming.'
              : 'Review the caption and platforms before confirming.',
          scheduledAt: params.scheduledAt,
          sourceActionId,
          targets,
          title:
            params.scheduledAt != null
              ? 'Schedule selected content'
              : 'Publish selected content',
          visibility: params.visibility,
        }),
      ],
      success: true,
    };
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
    const { caption, platforms, requestedScheduledAt } =
      this.readPublishRequest(params);
    if (
      requestedScheduledAt &&
      Number.isNaN(new Date(requestedScheduledAt).getTime())
    ) {
      return {
        creditsUsed: 0,
        success: false,
        error: 'scheduledAt must be a valid date and time.',
      };
    }
    return this.buildPublishCardResult(
      {
        caption,
        contentId,
        platforms,
        scheduledAt: requestedScheduledAt,
        visibility,
      },
      ctx,
    );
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
      const { caption, platforms, requestedScheduledAt, requestedTargets } =
        this.readPublishRequest(params);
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
          return this.buildPublishCardResult(
            {
              caption,
              contentId,
              platforms,
              scheduledAt: requestedScheduledAt,
              visibility,
            },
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
        const rejection = await this.rejectUnverifiedPublishCard(
          sourceActionId,
          ctx,
        );
        if (rejection) {
          return rejection;
        }
      }

      const postingSetId = readOptionalString(params.postingSetId);
      const timezone = readOptionalString(params.timezone);
      return this.publishConfirmedContent({
        caption,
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

  /**
   * Repurpose an existing post into a draft for another channel (#2588).
   * Deterministic mode is free; agent mode bills the content-engine rewrite
   * here (delegated billing), so the catalog cost is a ceiling, not a flat fee.
   * Both modes only ever produce drafts — the review gate stays intact.
   *
   * `sourcePostId` names a post the brand's own account published outside
   * Genfeed: it is saved as a Genfeed post first, with its media copied into
   * the Library, once the caller is proven to own its brand.
   */
  async repurposePost(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const sourcePostId = readOptionalString(params.sourcePostId);
    let postId = readOptionalString(params.postId);
    const platform = parsePlatform(readOptionalString(params.platform));
    const modeInput = readOptionalString(params.mode);
    const mode = Object.values(PostRepurposeMode).find(
      (candidate) => candidate === modeInput,
    );
    if ((!postId && !sourcePostId) || !platform || !mode) {
      return {
        creditsUsed: 0,
        error:
          'postId or sourcePostId, platform, and mode (deterministic | agent) are required to repurpose a post.',
        success: false,
      };
    }

    try {
      if (!postId && sourcePostId) {
        const saved = await this.saveSourcePost(sourcePostId, ctx);
        if (!saved.success) return saved.result;
        postId = saved.postId;
      }
      if (!postId) {
        return {
          creditsUsed: 0,
          error: 'postId or sourcePostId is required to repurpose a post.',
          success: false,
        };
      }
      const sourcePost = await this.postsService.findOneSelect(
        { id: postId, isDeleted: false, organizationId: ctx.organizationId },
        { brandId: true },
      );
      if (!sourcePost) {
        return {
          creditsUsed: 0,
          error: `Post ${postId} not found`,
          success: false,
        };
      }
      const brandId = readOptionalString(sourcePost.brandId);
      await authorizeSourceDraft(this.agentScopeContextService, ctx, brandId);

      const result = await this.postRepurposeService?.repurpose({
        credentialId: readOptionalString(params.credentialId),
        mode,
        organizationId: ctx.organizationId,
        platform,
        postId,
        userId: ctx.userId,
      });
      if (!result) {
        return {
          creditsUsed: 0,
          error: 'Post repurposing is not available on this deployment.',
          success: false,
        };
      }

      const creditsUsed =
        mode === PostRepurposeMode.AGENT ? TURBO_RUN_CAPTION_BASE_CREDITS : 0;
      if (creditsUsed > 0 && this.creditsUtilsService) {
        await this.creditsUtilsService.deductCreditsFromOrganization(
          ctx.organizationId,
          ctx.userId,
          creditsUsed,
          `Post repurpose (agent rewrite) ${postId}`,
          ActivitySource.SCRIPT,
          { brandId },
        );
      }

      return {
        creditsUsed,
        data: {
          adjustments: result.adjustments,
          id: String(result.draft.id),
          mode,
          platform,
          reviewTurboRunId: result.reviewTurboRunId || undefined,
          reviewItemId: result.reviewItemId || undefined,
          status: PostStatus.DRAFT,
        },
        isBillingDelegated: true,
        success: true,
      };
    } catch (error: unknown) {
      const detail = readRepurposeErrorDetail(error);
      if (!detail) {
        this.loggerService.error(
          `Post repurpose failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
          this.constructorName,
        );
      }
      return {
        creditsUsed: 0,
        error:
          detail ??
          'Post repurposing failed. Verify the post, target channel, and credential, then retry.',
        success: false,
      };
    }
  }
  private async saveSourcePost(
    sourcePostId: string,
    ctx: ToolExecutionContext,
  ): Promise<
    | { success: true; postId: string }
    | { success: false; result: AgentToolResult }
  > {
    if (!this.sourcePostLibraryService) {
      return {
        result: {
          creditsUsed: 0,
          error: 'Saving imported posts is not available on this deployment.',
          success: false,
        },
        success: false,
      };
    }
    const brandId = await this.sourcePostLibraryService.findBrandId(
      sourcePostId,
      ctx.organizationId,
    );
    if (!brandId) {
      return {
        result: {
          creditsUsed: 0,
          error: `Source post ${sourcePostId} not found`,
          success: false,
        },
        success: false,
      };
    }
    await authorizeSourceDraft(this.agentScopeContextService, ctx, brandId);
    try {
      const saved = await this.sourcePostLibraryService.saveAsPost(
        sourcePostId,
        { brandId, organizationId: ctx.organizationId, userId: ctx.userId },
      );
      return { postId: saved.postId, success: true };
    } catch (error: unknown) {
      if (!(error instanceof SourcePostMediaPendingError)) throw error;
      return {
        result: { creditsUsed: 0, error: error.message, success: false },
        success: false,
      };
    }
  }
}
