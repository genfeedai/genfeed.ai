import { readHttpExceptionDetail } from '@api/helpers/utils/error-response/http-exception-detail.util';
import {
  AGENT_VIDEO_MERGE_GATEWAY,
  AGENT_VIDEO_TRANSLATION_GATEWAY,
  AGENT_VIDEO_UPSCALE_GATEWAY,
  type IAgentVideoMergeGateway,
  type IAgentVideoTranslationGateway,
  type IAgentVideoUpscaleGateway,
} from '@api/services/agent-orchestrator/gateway/agent-generation-gateway.interface';
import { AgentAvatarTwinToolHandler } from '@api/services/agent-orchestrator/tools/agent-avatar-twin-tool-handler.service';
import { AgentMediaAssetGenerationService } from '@api/services/agent-orchestrator/tools/agent-media-asset-generation.service';
import {
  readMediaResponseString,
  toMediaResponseRecord,
} from '@api/services/agent-orchestrator/tools/agent-media-generation-response-readers';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  findInapplicableMediaTransformParameters,
  isDigitalTwinTransformOperation,
  isFalTransform,
  isMediaTransformOperation,
  MEDIA_MERGE_TRANSITION_EASE_UNSUPPORTED,
  MEDIA_MERGE_ZOOM_UNSUPPORTED,
  MEDIA_REFRAME_ASPECT_RATIOS,
  MEDIA_TRANSFORM_OPERATIONS,
  MEDIA_TRANSFORM_RESULT_KINDS,
  MEDIA_UPSCALE_QUOTE_OPERATION,
  type MediaOutputTransformOperation,
} from '@genfeedai/actions';
import { IngredientCategory, Status } from '@genfeedai/contracts';
import { createLibraryAssetRoute } from '@genfeedai/contracts/constants';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Inject, Injectable } from '@nestjs/common';
import { AgentFalTransformService } from './agent-fal-transform.service';

const MERGE_OPTIONAL_PARAMETERS = [
  'beatSyncCutStrategy',
  'isBeatSyncEnabled',
  'isCaptionsEnabled',
  'isMuteVideoAudio',
  'isResizeEnabled',
  'music',
  'musicVolume',
  'transition',
  'transitionDuration',
] as const;

/** Upscale fields that only a video upscale reads. */
const VIDEO_UPSCALE_PARAMETERS = [
  'model',
  'targetFps',
  'targetResolution',
] as const;

function fail(error: string): AgentToolResult {
  return { creditsUsed: 0, error, success: false };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isVideoIdList(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.length >= 2 && value.every(isNonEmptyString)
  );
}

function isLanguageList(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.length > 0 && value.every(isNonEmptyString)
  );
}

/**
 * Runtime owner of `transform_media`. Edit, reframe and upscale keep their
 * provider-backed implementations in the asset service; merge goes through the
 * generation gateway to the same orchestration the REST endpoint uses, so the
 * organization, user and brand scope and the DTO validation are shared. Video
 * upscale and translation take the same route.
 * The digital twin operations go to the twin enrollment, the same path as
 * the in-app recorder (#9688).
 */
@Traced()
@Injectable()
export class AgentMediaTransformService {
  constructor(
    private readonly assetGeneration: AgentMediaAssetGenerationService,
    @Inject(AGENT_VIDEO_MERGE_GATEWAY)
    private readonly mergeGateway: IAgentVideoMergeGateway,
    private readonly avatarTwins: AgentAvatarTwinToolHandler,
    @Inject(AGENT_VIDEO_UPSCALE_GATEWAY)
    private readonly upscaleGateway: IAgentVideoUpscaleGateway,
    private readonly falTransforms: AgentFalTransformService,
    @Inject(AGENT_VIDEO_TRANSLATION_GATEWAY)
    private readonly translationGateway: IAgentVideoTranslationGateway,
  ) {}

  async transformMedia(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const { operation } = params;
    if (!isMediaTransformOperation(operation)) {
      return fail(
        `operation must be one of: ${MEDIA_TRANSFORM_OPERATIONS.join(', ')}`,
      );
    }
    if (
      operation === 'merge' &&
      (params.zoomEaseCurve != null || params.zoomConfigs != null)
    ) {
      return fail(MEDIA_MERGE_ZOOM_UNSUPPORTED);
    }
    // FFmpeg's xfade has no easing, and a per-pixel custom transition is far
    // too slow for full-size clips, so an ease curve is refused, not ignored.
    if (operation === 'merge' && params.transitionEaseCurve != null) {
      return fail(MEDIA_MERGE_TRANSITION_EASE_UNSUPPORTED);
    }
    const inapplicable = findInapplicableMediaTransformParameters(
      operation,
      params,
    );
    if (inapplicable.length > 0) {
      return fail(
        `${inapplicable.join(', ')} ${inapplicable.length === 1 ? 'does' : 'do'} not apply to operation ${operation}`,
      );
    }

    const { operation: _operation, ...rest } = params;
    if (isFalTransform(operation)) {
      const scope = await this.assetGeneration.resolveMediaBrandContext(
        rest,
        ctx,
      );
      if ('error' in scope) return scope.error;
      return this.falTransforms.run(operation, rest, scope.context);
    }
    if (operation === MEDIA_UPSCALE_QUOTE_OPERATION) {
      return this.upscaleQuote(rest, ctx);
    }
    if (isDigitalTwinTransformOperation(operation)) {
      return operation === 'digital_twin'
        ? this.avatarTwins.start(rest, ctx)
        : this.avatarTwins.requestConsent(rest, ctx);
    }
    const result = await this.run(operation, rest, ctx);
    return result.success ? this.withKind(result, operation, rest) : result;
  }

  private run(
    operation: MediaOutputTransformOperation,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    switch (operation) {
      case 'edit':
        return this.assetGeneration.editImage(params, ctx);
      case 'reframe':
        return this.reframe(params, ctx);
      case 'upscale':
        return this.upscale(params, ctx);
      case 'merge':
        return this.merge(params, ctx);
      case 'translate':
        return this.translate(params, ctx);
    }
  }

  private async reframe(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!isNonEmptyString(params.imageId)) {
      return fail('imageId is required for operation reframe');
    }
    if (
      params.aspectRatio !== undefined &&
      !MEDIA_REFRAME_ASPECT_RATIOS.some((ratio) => ratio === params.aspectRatio)
    ) {
      return fail(
        `aspectRatio must be one of: ${MEDIA_REFRAME_ASPECT_RATIOS.join(', ')} for operation reframe`,
      );
    }
    return this.assetGeneration.reframeImage(params, ctx);
  }

  private async upscale(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const hasImage = isNonEmptyString(params.imageUrl);
    const hasVideo = isNonEmptyString(params.videoId);
    if (hasImage === hasVideo) {
      return fail(
        'Give exactly one of imageUrl or videoId for operation upscale',
      );
    }
    if (hasVideo) {
      return this.upscaleVideo(params, ctx);
    }
    const videoOnly = VIDEO_UPSCALE_PARAMETERS.filter(
      (key) => params[key] !== undefined && params[key] !== null,
    );
    if (videoOnly.length > 0) {
      return fail(
        `${videoOnly.join(', ')} ${videoOnly.length === 1 ? 'applies' : 'apply'} only to operation upscale with videoId`,
      );
    }
    return this.assetGeneration.upscaleImage(params, ctx);
  }

  private async upscaleQuote(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!isNonEmptyString(params.videoId)) {
      return fail('videoId is required for operation upscale_quote');
    }
    return this.quoteVideoUpscale(params, ctx);
  }

  /**
   * Upscales a finished Library video through the same endpoint the API uses,
   * so admission, the credit hold and its settlement are the API's. The new
   * video renders asynchronously; the caller polls it by id.
   */
  private async upscaleVideo(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const videoId = String(params.videoId ?? '');
    const scoped = await this.assetGeneration.resolveMediaBrandContext(
      params,
      ctx,
    );
    if ('error' in scoped) {
      return scoped.error;
    }

    try {
      const response = toMediaResponseRecord(
        await this.upscaleGateway.upscaleVideo({
          body: {
            ...(params.model !== undefined ? { model: params.model } : {}),
            ...(params.targetFps !== undefined
              ? { targetFps: params.targetFps }
              : {}),
            ...(params.targetResolution !== undefined
              ? { targetResolution: params.targetResolution }
              : {}),
          },
          principal: {
            allowedBrandIds: ctx.apiKeyContext?.allowedBrandIds,
            brandId: scoped.context.brandId,
            organizationId: ctx.organizationId,
            userId: ctx.userId,
          },
          resourceId: videoId,
        }),
      );
      const id = readMediaResponseString(response, 'id');
      if (!id) {
        return {
          creditsUsed: 0,
          error: 'Video upscale did not return an output id',
          isBillingDelegated: true,
          success: false,
        };
      }

      return {
        creditsUsed: 0,
        data: {
          id,
          sourceVideoId: videoId,
          status:
            readMediaResponseString(response, 'status') ?? Status.PROCESSING,
        },
        isBillingDelegated: true,
        nextActions: [
          {
            assetId: id,
            assetKind: 'video',
            ctas: [
              {
                href: createLibraryAssetRoute(IngredientCategory.VIDEO, id),
                label: 'View Library',
              },
            ],
            description: 'Upscaling the video into a new Library clip.',
            id: `video-upscale-${id}`,
            status: 'processing',
            title: 'Video upscale started',
            type: 'content_preview_card',
            videos: [],
          },
        ],
        success: true,
      };
    } catch (error: unknown) {
      return {
        creditsUsed: 0,
        error: readHttpExceptionDetail(error) ?? 'Video upscale failed',
        isBillingDelegated: true,
        success: false,
      };
    }
  }

  /** What a video upscale will cost, priced like the charge. Spends nothing. */
  private async quoteVideoUpscale(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const videoId = String(params.videoId ?? '');
    const targetFps =
      typeof params.targetFps === 'number' ? params.targetFps : 30;
    const targetResolution =
      typeof params.targetResolution === 'string'
        ? params.targetResolution
        : '1080p';

    try {
      const quote = await this.upscaleGateway.quoteVideoUpscale({
        allowedBrandIds: ctx.apiKeyContext?.allowedBrandIds,
        model: typeof params.model === 'string' ? params.model : undefined,
        organizationId: ctx.organizationId,
        targetFps,
        targetResolution,
        videoId,
      });

      return {
        creditsUsed: 0,
        data: {
          credits: quote.credits,
          model: quote.model,
          sourceVideoId: videoId,
          targetFps,
          targetResolution,
        },
        success: true,
      };
    } catch (error: unknown) {
      return {
        creditsUsed: 0,
        error: readHttpExceptionDetail(error) ?? 'Video upscale quote failed',
        success: false,
      };
    }
  }

  private async merge(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!isVideoIdList(params.ids)) {
      return fail('ids must list at least two video ids');
    }
    const body: Record<string, unknown> = {
      category: IngredientCategory.VIDEO,
      ids: params.ids,
    };
    for (const key of MERGE_OPTIONAL_PARAMETERS) {
      if (params[key] !== undefined && params[key] !== null) {
        body[key] = params[key];
      }
    }

    // Headless MCP calls carry no thread brand; resolve it like generate does.
    const scoped = await this.assetGeneration.resolveMediaBrandContext(
      params,
      ctx,
    );
    if ('error' in scoped) {
      return scoped.error;
    }

    try {
      const response = toMediaResponseRecord(
        await this.mergeGateway.mergeVideos({
          body,
          principal: {
            allowedBrandIds: ctx.apiKeyContext?.allowedBrandIds,
            brandId: scoped.context.brandId,
            organizationId: ctx.organizationId,
            userId: ctx.userId,
          },
        }),
      );
      const id = readMediaResponseString(response, 'id');
      if (!id) {
        return fail('Video merge did not return an output id');
      }
      const status =
        readMediaResponseString(response, 'status') ?? Status.PROCESSING;

      return {
        creditsUsed: 0,
        data: { id, status },
        nextActions: [
          {
            assetId: id,
            assetKind: 'video',
            ctas: [
              {
                href: createLibraryAssetRoute(IngredientCategory.VIDEO, id),
                label: 'View Library',
              },
            ],
            description: `Merging ${params.ids.length} videos into one clip.`,
            id: `video-merge-${id}`,
            status: 'processing',
            title: 'Video merge started',
            type: 'content_preview_card',
            videos: [],
          },
        ],
        success: true,
      };
    } catch (error: unknown) {
      return fail(
        error instanceof Error ? error.message : 'Video merge failed',
      );
    }
  }

  /**
   * Dubs a finished Library video through the same service the API route uses,
   * which bills each language. A language HeyGen refuses does not stop the
   * others, so the result names what did not start and what is unconfirmed.
   */
  private async translate(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const { languages, videoId } = params;
    if (!isNonEmptyString(videoId)) {
      return fail('videoId is required for operation translate');
    }
    if (!isLanguageList(languages)) {
      return fail('languages must list at least one language code');
    }
    const scoped = await this.assetGeneration.resolveMediaBrandContext(
      params,
      ctx,
    );
    if ('error' in scoped) {
      return scoped.error;
    }

    // A thread works in one brand, so it may only dub that brand's videos. A
    // key's own brand limit still applies on top.
    const keyBrandIds = ctx.apiKeyContext?.allowedBrandIds;
    const threadBrandId = ctx.validatedScope?.brandId;
    const allowedBrandIds = threadBrandId
      ? [threadBrandId].filter((id) => keyBrandIds?.includes(id) ?? true)
      : keyBrandIds;

    try {
      const response = await this.translationGateway.translateVideo({
        body: { languages },
        principal: {
          ...(allowedBrandIds ? { allowedBrandIds } : {}),
          brandId: scoped.context.brandId,
          organizationId: ctx.organizationId,
          userId: ctx.userId,
        },
        resourceId: videoId,
      });
      const { unconfirmedIds } = response;
      const videos = response.data.map((resource) => {
        const record = toMediaResponseRecord({ data: resource });
        return {
          id: resource.id,
          language: readMediaResponseString(record, 'language'),
          status:
            readMediaResponseString(record, 'status') ?? Status.PROCESSING,
        };
      });
      const [first] = videos;
      if (!first) {
        return {
          creditsUsed: 0,
          error: 'Video translation did not return an output id',
          isBillingDelegated: true,
          success: false,
        };
      }
      const notStarted = languages.filter(
        (language) => !videos.some((video) => video.language === language),
      );

      return {
        creditsUsed: 0,
        data: {
          id: first.id,
          notStarted,
          sourceVideoId: videoId,
          status: first.status,
          unconfirmed: unconfirmedIds,
          videos,
        },
        isBillingDelegated: true,
        nextActions: videos.map(({ id, language }) => ({
          assetId: id,
          assetKind: 'video' as const,
          ctas: [
            {
              href: createLibraryAssetRoute(IngredientCategory.VIDEO, id),
              label: 'View Library',
            },
          ],
          description: unconfirmedIds.includes(id)
            ? `The provider did not answer${language ? ` for ${language}` : ''}. Genfeed keeps checking for the video, so do not start it again.`
            : `Dubbing the video into a new Library clip${language ? ` (${language})` : ''}.`,
          id: `video-translation-${id}`,
          status: 'processing' as const,
          title: unconfirmedIds.includes(id)
            ? 'Video translation unconfirmed'
            : 'Video translation started',
          type: 'content_preview_card' as const,
          videos: [],
        })),
        success: true,
      };
    } catch (error: unknown) {
      return {
        creditsUsed: 0,
        error: readHttpExceptionDetail(error) ?? 'Video translation failed',
        isBillingDelegated: true,
        success: false,
      };
    }
  }

  /** MCP cards read `kind` off the result data to pick image or video. */
  private withKind(
    result: AgentToolResult,
    operation: MediaOutputTransformOperation,
    params: Record<string, unknown>,
  ): AgentToolResult {
    const isVideoUpscale =
      operation === 'upscale' && isNonEmptyString(params.videoId);
    return {
      ...result,
      data: {
        ...(typeof result.data === 'object' && result.data !== null
          ? result.data
          : {}),
        kind: isVideoUpscale
          ? 'video'
          : MEDIA_TRANSFORM_RESULT_KINDS[operation],
      },
    };
  }
}
