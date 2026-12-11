import { PersonasService } from '@api/collections/personas/services/personas.service';
import { normalizeRequestedSkillSlugs } from '@api/collections/skills/utils/requested-skill-slugs.util';
import { readHttpExceptionDetail } from '@api/helpers/utils/error-response/http-exception-detail.util';
import {
  AGENT_GENERATION_GATEWAY,
  type AgentGenerationPrincipal,
  type IAgentGenerationGateway,
} from '@api/services/agent-orchestrator/gateway/agent-generation-gateway.interface';
import { AgentGenerationScopeService } from '@api/services/agent-orchestrator/tools/agent-generation-scope.service';
import { buildIdentityAvatarVideoBody } from '@api/services/agent-orchestrator/tools/agent-identity-avatar-body.util';
import {
  buildImageGenerationResult,
  buildMediaAssetData,
  readImageDispatchResult,
} from '@api/services/agent-orchestrator/tools/agent-image-generation-result';
import {
  buildMediaGenerationIncompleteResult,
  completeFirstMediaMission,
  describeVideoGenerationFailure,
} from '@api/services/agent-orchestrator/tools/agent-media-generation-aftermath.util';
import { pickMediaGenerationOverrides } from '@api/services/agent-orchestrator/tools/agent-media-generation-overrides';
import {
  readMediaReferenceStrings,
  resolveGenerationReferences,
} from '@api/services/agent-orchestrator/tools/agent-media-generation-references';
import {
  readMediaAssetUrl,
  readMediaGenerationHarnessFields,
  readMediaResponseString,
  readMediaResponseValue,
  readUsableCdnAssetUrl,
  toMediaResponseRecord,
} from '@api/services/agent-orchestrator/tools/agent-media-generation-response-readers';
import { pickStructuredPromptDtoFields } from '@api/services/agent-orchestrator/tools/agent-media-structured-prompt.util';
import { AgentOnboardingToolHandler } from '@api/services/agent-orchestrator/tools/agent-onboarding-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import { ContentQualityScorerService } from '@api/services/content-quality/content-quality-scorer.service';
import {
  IngredientCategory,
  RouterPriority,
  Status,
} from '@genfeedai/contracts';
import {
  createLibraryAssetRoute,
  DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
  DEFAULT_AGENT_VIDEO_ASPECT_RATIO,
  DEFAULT_AGENT_VIDEO_DURATION_SECONDS,
  resolveAgentGenerationDimensions,
} from '@genfeedai/contracts/constants';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Inject, Injectable, Optional } from '@nestjs/common';

interface AgentBrandsServiceLike {
  findOne: (
    params: Record<string, unknown>,
    context?: string,
  ) => Promise<Record<string, unknown> | null>;
}

@Traced()
@Injectable()
export class AgentMediaAssetGenerationService {
  constructor(
    private readonly loggerService: LoggerService,
    private readonly configService: ConfigService,
    @Inject(AGENT_GENERATION_GATEWAY)
    private readonly generationGateway: IAgentGenerationGateway,
    private readonly onboardingHandler: AgentOnboardingToolHandler,
    @Inject('AGENT_BRANDS_SERVICE')
    readonly _brandsService: AgentBrandsServiceLike,
    @Optional()
    private readonly contentQualityScorerService?: ContentQualityScorerService,
    @Optional()
    private readonly personasService?: PersonasService,
    @Optional()
    private readonly scopeService?: AgentGenerationScopeService,
  ) {}

  /**
   * Tool context is the agent's principal: the signed-in user the turn runs as,
   * inside the organization the run was validated against.
   */
  private toPrincipal(ctx: ToolExecutionContext): AgentGenerationPrincipal {
    return {
      brandId: ctx.brandId,
      organizationId: ctx.organizationId,
      userId: ctx.userId,
    };
  }

  async resolveMediaBrandContext(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<{ context: ToolExecutionContext } | { error: AgentToolResult }> {
    if (this.scopeService) {
      const resolved = await this.scopeService.resolveBrand(params, ctx);
      if ('error' in resolved) {
        return { error: resolved.error };
      }
      return { context: { ...ctx, brandId: resolved.brandId } };
    }

    const explicitId =
      typeof params.brandId === 'string' && params.brandId.trim().length > 0
        ? params.brandId.trim()
        : ctx.brandId;
    if (!explicitId) {
      return {
        error: {
          creditsUsed: 0,
          error:
            'Select a brand before generating. Pass brandId from get_brands; the first organization brand is not used automatically.',
          success: false,
        },
      };
    }

    return { context: { ...ctx, brandId: explicitId } };
  }

  private readRequestedModel(
    ctx: ToolExecutionContext,
    params: Record<string, unknown>,
  ): string | undefined {
    return (
      ctx.generationSettings?.model ??
      (typeof params.model === 'string' && params.model.trim().length > 0
        ? params.model.trim()
        : (ctx.generationModelOverride ?? undefined)) ??
      // An approved generation that was routed at consent runs the model the
      // approval froze, so it is neither routed again nor priced differently.
      ctx.approvedGenerationQuote?.model
    );
  }

  private normalizeMediaParams(
    params: Record<string, unknown>,
  ): Record<string, unknown> {
    return {
      ...params,
      requestedSkillSlugs: normalizeRequestedSkillSlugs(
        params.requestedSkillSlugs,
      ),
    };
  }

  async generateImage(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    params = this.normalizeMediaParams(params);
    const resolvedContext = await this.resolveMediaBrandContext(params, ctx);
    if ('error' in resolvedContext) {
      return resolvedContext.error;
    }
    ctx = resolvedContext.context;

    const rawPrompt =
      (params.prompt as string | undefined) ??
      (params.description as string | undefined) ??
      (params.text as string | undefined) ??
      '';
    const scopedPrompt = this.scopeService
      ? await this.scopeService.applySelectedContext({
          ctx,
          params,
          prompt: rawPrompt,
        })
      : { prompt: rawPrompt, receipt: undefined };
    if ('error' in scopedPrompt) {
      return scopedPrompt.error;
    }
    const prompt = scopedPrompt.prompt;
    const promptPreview = rawPrompt.substring(0, 80);
    const imageUrl =
      (params.imageUrl as string | undefined) || ctx.attachmentUrls?.[0];
    const resolvedReferences = await resolveGenerationReferences({
      attachmentFallback: imageUrl,
      ctx,
      explicitReferences: params.references,
      handles: params.characterHandles,
      modelKey: this.readRequestedModel(ctx, params),
      personasService: this.personasService,
    });
    if (resolvedReferences.error) {
      return resolvedReferences.error;
    }
    const body = this.buildImageGenerationBody({
      ctx,
      params,
      prompt,
      references: resolvedReferences.references,
    });

    let response: Record<string, unknown>;
    try {
      response = toMediaResponseRecord(
        await this.generationGateway.generateImage({
          approvedGenerationQuote: ctx.approvedGenerationQuote,
          body,
          ...(prompt !== rawPrompt ? { originalPrompt: rawPrompt } : {}),
          principal: this.toPrincipal(ctx),
        }),
      );
    } catch (error) {
      // Timeout/hard failure must not produce a successful empty preview card.
      const message =
        readHttpExceptionDetail(error) || 'Image generation failed';
      this.loggerService.warn(
        `generateImage failed for org=${ctx.organizationId}: ${message}`,
      );
      return buildMediaGenerationIncompleteResult({
        assetKind: 'image',
        error: message,
        promptPreview,
        status: Status.PROCESSING,
      });
    }

    const output = readImageDispatchResult(
      response,
      this.configService.ingredientsEndpoint,
    );
    if ('error' in output) {
      this.loggerService.warn(
        `Image generation for org=${ctx.organizationId}: ${output.error}`,
      );
      return buildMediaGenerationIncompleteResult({
        assetKind: 'image',
        assetId: output.id,
        error: output.error,
        promptPreview,
        status: Status.FAILED,
      });
    }
    const { id, cdnUrl } = output;
    if (cdnUrl) {
      this.scoreAsset(id, 'image', ctx.organizationId);
    }
    const onboardingNextActions = cdnUrl
      ? await this.completeMission(ctx, 'generate_first_image')
      : undefined;
    const result = buildImageGenerationResult(
      id,
      cdnUrl,
      promptPreview,
      onboardingNextActions,
    );
    return this.withGenerationReceipt(
      result,
      scopedPrompt.receipt,
      'image',
      response,
    );
  }

  private buildImageGenerationBody(input: {
    ctx: ToolExecutionContext;
    params: Record<string, unknown>;
    prompt: string;
    references: string[];
  }): Record<string, unknown> {
    const dimensions = resolveAgentGenerationDimensions(
      input.ctx.generationSettings?.aspectRatio ||
        (input.params.aspectRatio as string) ||
        DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
    );
    const rawRequestedOutputs =
      input.ctx.generationSettings?.outputs ?? input.params.outputs;
    const requestedOutputs =
      typeof rawRequestedOutputs === 'number' &&
      Number.isFinite(rawRequestedOutputs)
        ? Math.min(8, Math.max(1, Math.round(rawRequestedOutputs)))
        : undefined;
    const body: Record<string, unknown> = {
      height: dimensions.height,
      prompt: input.prompt,
      text: input.prompt,
      waitForCompletion: false,
      width: dimensions.width,
      ...(input.params.requestedSkillSlugs
        ? { requestedSkillSlugs: input.params.requestedSkillSlugs }
        : {}),
      ...pickMediaGenerationOverrides(input.params),
      ...pickStructuredPromptDtoFields('image', input.params),
      ...(requestedOutputs ? { outputs: requestedOutputs } : {}),
      ...(input.ctx.brandId ? { brandId: input.ctx.brandId } : {}),
      ...(input.ctx.runId ? { workflowExecutionId: input.ctx.runId } : {}),
      ...(input.ctx.sourceActionId
        ? { sourceActionId: input.ctx.sourceActionId }
        : {}),
      ...(input.ctx.strategyId
        ? { agentStrategyId: input.ctx.strategyId }
        : {}),
      ...(input.references.length > 0 ? { references: input.references } : {}),
    };
    const requestedModel = this.readRequestedModel(input.ctx, input.params);
    const resolution =
      input.ctx.generationSettings?.resolution ?? input.params.resolution;
    const aspectRatio =
      input.ctx.generationSettings?.aspectRatio ?? input.params.aspectRatio;
    if (typeof resolution === 'string') body.resolution = resolution;
    if (typeof aspectRatio === 'string') body.aspectRatio = aspectRatio;
    if (input.params.transparentBackground === true)
      body.transparentBackground = true;
    if (requestedModel) {
      body.model = requestedModel;
    } else {
      body.autoSelectModel = true;
      body.prioritize = input.ctx.generationPriority || RouterPriority.QUALITY;
    }
    return body;
  }

  async editImage(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const scoped = await this.resolveMediaBrandContext(params, ctx);
    if ('error' in scoped) return scoped.error;
    ctx = scoped.context;
    if (
      typeof params.imageId !== 'string' ||
      typeof params.prompt !== 'string' ||
      !params.prompt.trim()
    )
      return {
        success: false,
        creditsUsed: 0,
        error: 'Provide a source image id and an editing instruction.',
      };
    try {
      const body: Record<string, unknown> = {
        prompt: params.prompt,
        brandId: ctx.brandId,
        waitForCompletion: true,
      };
      for (const key of [
        'model',
        'references',
        'maskId',
        'size',
        'outputs',
        'seed',
        'resolution',
        'aspectRatio',
      ])
        if (params[key] !== undefined) body[key] = params[key];
      if (ctx.sourceActionId) body.sourceActionId = ctx.sourceActionId;
      const response = toMediaResponseRecord(
        await this.generationGateway.editImage({
          resourceId: params.imageId,
          body,
          principal: this.toPrincipal(ctx),
        }),
      );
      const id = readMediaResponseString(response, 'id');
      const url = readUsableCdnAssetUrl(
        response,
        this.configService.ingredientsEndpoint,
      );
      if (!id)
        return {
          success: false,
          isBillingDelegated: true,
          creditsUsed: 0,
          error: 'Image editing returned no asset id.',
        };
      const status = readMediaResponseString(response, 'status')?.toLowerCase();
      if (!url && status !== Status.PROCESSING)
        return {
          success: false,
          isBillingDelegated: true,
          creditsUsed: 0,
          error: 'Image editing did not produce a usable image.',
        };
      const result = buildImageGenerationResult(
        id,
        url,
        params.prompt.substring(0, 80),
        undefined,
      );
      const outputIds = readMediaReferenceStrings(
        readMediaResponseValue(response, 'pendingIngredientIds'),
        8,
      );
      return {
        ...result,
        data: {
          ...(typeof result.data === 'object' && result.data !== null
            ? result.data
            : {}),
          sourceImageId: params.imageId,
          outputIds: outputIds.length ? outputIds : [id],
        },
      };
    } catch (error: unknown) {
      return {
        success: false,
        isBillingDelegated: true,
        creditsUsed: 0,
        error: readHttpExceptionDetail(error) ?? 'Image editing failed',
      };
    }
  }

  async reframeImage(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const imageId = String(params.imageId || '');
    const aspectRatio = String(
      params.aspectRatio || DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
    );
    const dimensions = resolveAgentGenerationDimensions(aspectRatio);
    const response = toMediaResponseRecord(
      await this.generationGateway.reframeImage({
        body: {
          format:
            aspectRatio === '1:1'
              ? 'square'
              : aspectRatio === '9:16' || aspectRatio === '3:4'
                ? 'portrait'
                : 'landscape',
          height: dimensions.height,
          text: `Reframe to ${aspectRatio}`,
          waitForCompletion: true,
          width: dimensions.width,
        },
        principal: this.toPrincipal(ctx),
        resourceId: imageId,
      }),
    );
    const id = readMediaResponseString(response, 'id');
    const cdnUrl = readMediaAssetUrl(
      response,
      this.configService.ingredientsEndpoint,
    );

    return {
      creditsUsed: 0,
      data: { id, sourceImageId: imageId, status: Status.GENERATED },
      nextActions: id
        ? [
            {
              assetId: id,
              assetKind: 'image',
              ctas: [
                {
                  href: createLibraryAssetRoute(IngredientCategory.IMAGE, id),
                  label: 'View Library',
                },
              ],
              description: `Reframed to ${aspectRatio}`,
              id: `image-reframe-${id}`,
              images: cdnUrl ? [cdnUrl] : [],
              title: 'Image reframed',
              type: 'content_preview_card',
            },
          ]
        : [],
      success: true,
    };
  }

  async upscaleImage(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const response = toMediaResponseRecord(
      await this.generationGateway.generateImage({
        body: {
          model: 'replicate-topaz-video-upscale',
          prompt: 'upscale',
          referenceImages: [params.imageUrl as string],
          text: 'upscale',
          waitForCompletion: true,
        },
        principal: this.toPrincipal(ctx),
      }),
    );
    return this.buildSimpleAssetResult({
      billingDelegated: true,
      description: 'Image upscaled',
      endpoint: 'image',
      idPrefix: 'image-upscale',
      mediaKey: 'images',
      response,
      title: 'Image upscaled',
    });
  }

  async generateVideo(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    params = this.normalizeMediaParams(params);
    const resolvedContext = await this.resolveMediaBrandContext(params, ctx);
    if ('error' in resolvedContext) {
      return resolvedContext.error;
    }
    ctx = resolvedContext.context;

    const requestedModel = this.readRequestedModel(ctx, params);
    const dimensions = resolveAgentGenerationDimensions(
      ctx.generationSettings?.aspectRatio ||
        (params.aspectRatio as string) ||
        DEFAULT_AGENT_VIDEO_ASPECT_RATIO,
    );
    const imageUrl =
      (params.imageUrl as string | undefined) || ctx.attachmentUrls?.[0];
    const resolvedReferences = await resolveGenerationReferences({
      ctx,
      explicitReferences: params.references,
      handles: params.characterHandles,
      modelKey: requestedModel,
      personasService: this.personasService,
    });
    if (resolvedReferences.error) {
      return resolvedReferences.error;
    }
    const audioUrl = params.audioUrl as string | undefined;
    const rawPrompt = String(params.prompt ?? '');
    const scopedPrompt = this.scopeService
      ? await this.scopeService.applySelectedContext({
          ctx,
          params,
          prompt: rawPrompt,
        })
      : { prompt: rawPrompt, receipt: undefined };
    if ('error' in scopedPrompt) {
      return scopedPrompt.error;
    }
    const prompt = scopedPrompt.prompt;
    const body = this.buildVideoBody({
      audioUrl,
      ctx,
      dimensions,
      duration:
        ctx.generationSettings?.duration ||
        (params.duration as number) ||
        DEFAULT_AGENT_VIDEO_DURATION_SECONDS,
      endFrame:
        typeof params.endFrame === 'string' ? params.endFrame : undefined,
      extraReferences: resolvedReferences.references,
      imageUrl,
      isDraft: params.isDraft === true,
      model: requestedModel,
      params,
      prompt,
      requestedSkillSlugs: params.requestedSkillSlugs,
      resolution:
        typeof params.resolution === 'string' ? params.resolution : undefined,
      sourceVideoId: readOptionalString(params.sourceVideoId),
      videoReferences: readMediaReferenceStrings(params.videoReferences, 10),
    });
    const promptPreview = rawPrompt.substring(0, 80);
    let response: Record<string, unknown>;
    try {
      response = toMediaResponseRecord(
        await this.generationGateway.generateVideo({
          approvedGenerationQuote: ctx.approvedGenerationQuote,
          body,
          ...(prompt !== rawPrompt ? { originalPrompt: rawPrompt } : {}),
          principal: this.toPrincipal(ctx),
        }),
      );
    } catch (error) {
      const failure = describeVideoGenerationFailure(error);
      this.loggerService.warn(
        `generateVideo failed for org=${ctx.organizationId}: ${failure.error}`,
      );
      return buildMediaGenerationIncompleteResult({
        ...failure,
        assetKind: 'video',
        promptPreview,
        status: Status.PROCESSING,
      });
    }
    const id = readMediaResponseString(response, 'id');
    const cdnUrl = readMediaAssetUrl(
      response,
      this.configService.ingredientsEndpoint,
    );

    if (!id) {
      const error = 'Video generation returned no asset id.';
      this.loggerService.warn(
        `generateVideo returned no asset for org=${ctx.organizationId}`,
      );
      return buildMediaGenerationIncompleteResult({
        assetKind: 'video',
        error,
        promptPreview,
        status: Status.PROCESSING,
      });
    }

    if (id && cdnUrl) {
      // Fire-and-forget quality scoring must not delay the generation result.
      this.scoreAsset(id, 'video', ctx.organizationId);
    }
    // The job exists and is billed from here on. Onboarding bookkeeping is
    // best effort: its failure must not turn the result into a 500.
    const onboardingNextActions = cdnUrl
      ? await this.completeMission(ctx, 'generate_first_video')
      : undefined;
    const status = cdnUrl ? Status.GENERATED : Status.PROCESSING;

    return this.withGenerationReceipt(
      {
        creditsUsed: 0,
        data: buildMediaAssetData(id, status, cdnUrl),
        isBillingDelegated: true,
        nextActions: [
          {
            ctas: [
              {
                href: createLibraryAssetRoute(IngredientCategory.VIDEO, id),
                label: 'View Library',
              },
            ],
            assetId: id,
            assetKind: 'video',
            description: `Video ${cdnUrl ? 'generated' : 'is generating'} from: "${promptPreview}"`,
            id: `video-gen-${id}`,
            status: cdnUrl ? 'completed' : 'processing',
            title: cdnUrl ? 'Video generated' : 'Video generating',
            type: 'content_preview_card',
            videos: cdnUrl ? [cdnUrl] : [],
          },
          ...(onboardingNextActions ?? []),
        ],
        success: true,
      },
      scopedPrompt.receipt,
      'video',
      response,
    );
  }

  async generateMusic(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const resolvedContext = await this.resolveMediaBrandContext(params, ctx);
    if ('error' in resolvedContext) {
      return resolvedContext.error;
    }
    ctx = resolvedContext.context;
    const response = toMediaResponseRecord(
      await this.generationGateway.generateMusic({
        body: {
          ...(typeof params.model === 'string' && params.model.trim()
            ? { model: params.model.trim() }
            : { autoSelectModel: true }),
          duration: (params.duration as number) || 10,
          text: params.text as string,
          waitForCompletion: true,
          ...pickMediaGenerationOverrides(params),
          ...pickStructuredPromptDtoFields('music', params),
          ...(ctx.runId ? { workflowExecutionId: ctx.runId } : {}),
          ...(ctx.strategyId ? { agentStrategyId: ctx.strategyId } : {}),
        },
        principal: this.toPrincipal(ctx),
      }),
    );
    const result = this.buildSimpleAssetResult({
      billingDelegated: true,
      description: `Music generated from: "${(params.text as string).substring(0, 80)}"`,
      endpoint: 'music',
      mediaKey: 'audio',
      response,
      title: 'Music generated',
    });
    return {
      ...result,
      data: {
        ...(result.data ?? {}),
        ...readMediaGenerationHarnessFields(response),
      },
    };
  }

  async generateVoice(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const resolvedContext = await this.resolveMediaBrandContext(params, ctx);
    if ('error' in resolvedContext) {
      return resolvedContext.error;
    }
    ctx = resolvedContext.context;
    const response = toMediaResponseRecord(
      await this.generationGateway.generateVoice({
        body: {
          text: params.text as string,
          voiceId: params.voiceId as string,
          waitForCompletion: false,
          ...pickMediaGenerationOverrides(params),
          ...pickStructuredPromptDtoFields('voice', params),
          ...(ctx.sourceActionId ? { sourceActionId: ctx.sourceActionId } : {}),
        },
        principal: this.toPrincipal(ctx),
      }),
    );
    const id = readMediaResponseString(response, 'id');
    const cdnUrl =
      readMediaResponseString(response, 'audioUrl') ??
      readMediaAssetUrl(response, this.configService.ingredientsEndpoint);

    const status = cdnUrl ? Status.GENERATED : Status.PROCESSING;
    return {
      creditsUsed: 0,
      data: {
        ...(id ? buildMediaAssetData(id, status, cdnUrl) : { status }),
        ...readMediaGenerationHarnessFields(response),
      },
      isBillingDelegated: true,
      nextActions: id
        ? [
            {
              assetId: id,
              assetKind: 'voice',
              audio: cdnUrl ? [cdnUrl] : [],
              ctas: [
                {
                  href: createLibraryAssetRoute(IngredientCategory.VOICE, id),
                  label: 'View Library',
                },
              ],
              description: `Speech ${cdnUrl ? 'generated' : 'is generating'}: "${(params.text as string).substring(0, 80)}"`,
              id: `voice-gen-${id}`,
              status: cdnUrl ? 'completed' : 'processing',
              title: cdnUrl ? 'Voice generated' : 'Voice generating',
              type: 'content_preview_card',
            },
          ]
        : [],
      success: Boolean(id),
    };
  }

  async generateAsIdentity(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const text = params.text as string;
    if (!text) {
      return { creditsUsed: 0, error: 'text is required', success: false };
    }
    // The identity (avatar photo and voice) is read from this brand, so it is
    // resolved and access-checked like every other generation. Without it a
    // call that only names brandId (MCP) would fall to the organization's
    // first brand.
    const resolvedContext = await this.resolveMediaBrandContext(params, ctx);
    if ('error' in resolvedContext) return resolvedContext.error;
    const scopedCtx = resolvedContext.context;
    const response = toMediaResponseRecord(
      await this.generationGateway.generateAvatarVideo({
        body: buildIdentityAvatarVideoBody(text, params, scopedCtx),
        principal: this.toPrincipal(scopedCtx),
      }),
    );
    const id = readMediaResponseString(response, 'id');

    return {
      creditsUsed: 0,
      data: {
        id,
        message:
          'Avatar video generation started using your identity (avatar + cloned voice).',
        status: 'processing',
      },
      isBillingDelegated: true,
      nextActions: id
        ? [
            {
              assetId: id,
              assetKind: 'video',
              ctas: [
                {
                  href: createLibraryAssetRoute(IngredientCategory.VIDEO, id),
                  label: 'View Library',
                },
              ],
              description: `Avatar video generating: "${text.substring(0, 80)}"`,
              id: `identity-gen-${id}`,
              title: 'Identity video generating',
              type: 'content_preview_card',
            },
          ]
        : [],
      success: true,
    };
  }

  private buildVideoBody(params: {
    audioUrl?: string;
    ctx: ToolExecutionContext;
    dimensions: { height: number; width: number };
    duration: number;
    endFrame?: string;
    extraReferences?: string[];
    imageUrl?: string;
    /** The cheap first pass; flagged so retry accounting can tell it from the full render. */
    isDraft?: boolean;
    model?: string;
    params: Record<string, unknown>;
    prompt: string;
    requestedSkillSlugs?: unknown;
    resolution?: string;
    sourceVideoId?: string;
    videoReferences?: string[];
  }): Record<string, unknown> {
    const body: Record<string, unknown> = {
      duration: params.duration,
      height: params.dimensions.height,
      prompt: params.prompt,
      text: params.prompt,
      waitForCompletion: false,
      width: params.dimensions.width,
      ...pickMediaGenerationOverrides(params.params),
      ...pickStructuredPromptDtoFields('video', params.params),
      ...(params.ctx.brandId ? { brandId: params.ctx.brandId } : {}),
      ...(params.ctx.runId ? { workflowExecutionId: params.ctx.runId } : {}),
      ...(params.ctx.sourceActionId
        ? { sourceActionId: params.ctx.sourceActionId }
        : {}),
      ...(params.ctx.strategyId
        ? { agentStrategyId: params.ctx.strategyId }
        : {}),
      ...(params.sourceVideoId ? { sourceVideoId: params.sourceVideoId } : {}),
      ...(params.endFrame ? { endFrame: params.endFrame } : {}),
      ...(params.isDraft ? { isDraft: true } : {}),
      ...(params.requestedSkillSlugs
        ? { requestedSkillSlugs: params.requestedSkillSlugs }
        : {}),
      ...(params.resolution ? { resolution: params.resolution } : {}),
      ...(params.videoReferences && params.videoReferences.length > 0
        ? { videoReferences: params.videoReferences }
        : {}),
    };
    if (params.sourceVideoId && (params.audioUrl || params.imageUrl))
      throw new Error(
        'Source-video edits cannot use imageUrl or audioUrl. Use references for identity images.',
      );
    if (params.audioUrl && params.imageUrl) {
      // Avatar mode is selected only for the paired image + audio payload.
      body.model = 'kwaivgi/kling-avatar-v2';
      body.audioUrl = params.audioUrl;
      body.references = [params.imageUrl];
    } else if (params.model) {
      body.model = params.model;
      if (params.imageUrl) body.references = [params.imageUrl];
    } else {
      body.autoSelectModel = true;
      body.prioritize = params.ctx.generationPriority || RouterPriority.QUALITY;
      if (params.imageUrl) body.references = [params.imageUrl];
    }
    if (params.extraReferences && params.extraReferences.length > 0) {
      // References sent without an image are character or style references,
      // not a start frame.
      if (!params.imageUrl) body.referenceUse = 'identity';
      const existing = Array.isArray(body.references)
        ? (body.references as string[])
        : [];
      const seen = new Set(existing);
      const merged = [...existing];
      for (const reference of params.extraReferences) {
        if (seen.has(reference)) {
          continue;
        }
        seen.add(reference);
        merged.push(reference);
      }
      body.references = merged;
    }
    return body;
  }

  private buildSimpleAssetResult(params: {
    assetUrl?: string;
    billingDelegated: boolean;
    description: string;
    endpoint: 'image' | 'music' | 'voice';
    id?: string;
    idPrefix?: string;
    mediaKey: 'audio' | 'images';
    response: Record<string, unknown>;
    title: string;
  }): AgentToolResult {
    const id = params.id ?? readMediaResponseString(params.response, 'id');
    const assetUrl =
      params.assetUrl ??
      readMediaAssetUrl(
        params.response,
        this.configService.ingredientsEndpoint,
      );
    return {
      creditsUsed: 0,
      data: id
        ? buildMediaAssetData(id, Status.GENERATED, assetUrl)
        : { status: Status.GENERATED },
      ...(params.billingDelegated ? { isBillingDelegated: true } : {}),
      nextActions: id
        ? [
            {
              ctas: [
                {
                  href: createLibraryAssetRoute(
                    mediaAssetLibraryCategory(params.endpoint),
                    id,
                  ),
                  label: 'View Library',
                },
              ],
              description: params.description,
              id: `${params.idPrefix ?? `${params.endpoint}-gen`}-${id}`,
              [params.mediaKey]: assetUrl ? [assetUrl] : [],
              title: params.title,
              type: 'content_preview_card',
            },
          ]
        : [],
      success: true,
    };
  }

  /** Never mint an empty content preview for incomplete media generation. */
  private completeMission(
    ctx: ToolExecutionContext,
    missionId: 'generate_first_image' | 'generate_first_video',
  ) {
    return completeFirstMediaMission(
      this.onboardingHandler,
      this.loggerService,
      ctx,
      missionId,
    );
  }

  private withGenerationReceipt(
    result: AgentToolResult,
    receipt:
      | { brandId: string; isPersisted: false; sources: unknown[] }
      | undefined,
    kind: 'image' | 'video',
    response: Record<string, unknown>,
  ): AgentToolResult {
    return {
      ...result,
      data: {
        ...(result.data ?? {}),
        kind,
        ...readMediaGenerationHarnessFields(response),
        ...(receipt ? { contextReceipt: receipt } : {}),
      },
    };
  }

  private scoreAsset(
    id: string,
    type: 'image' | 'video',
    organizationId: string,
  ): void {
    this.contentQualityScorerService
      ?.scoreAndTag(id, type, { organizationId })
      .catch((error) =>
        this.loggerService.error(
          `Auto quality check failed for ${type}`,
          error,
        ),
      );
  }
}

function mediaAssetLibraryCategory(
  endpoint: 'image' | 'music' | 'voice',
): IngredientCategory {
  switch (endpoint) {
    case 'music':
      return IngredientCategory.MUSIC;
    case 'voice':
      return IngredientCategory.VOICE;
    default:
      return IngredientCategory.IMAGE;
  }
}
