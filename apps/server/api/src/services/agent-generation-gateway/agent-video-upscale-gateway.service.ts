import { VideoEditDto } from '@api/collections/videos/dto/video-edit.dto';
import { VideoUpscaleService } from '@api/collections/videos/services/video-upscale.service';
import { VideoUpscaleQuoteService } from '@api/collections/videos/services/video-upscale-quote.service';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { AgentEndpointInvoker } from '@api/services/agent-generation-gateway/agent-endpoint-invoker.service';
import type {
  AgentGenerationResourceInput,
  AgentVideoUpscaleQuote,
  AgentVideoUpscaleQuoteInput,
  IAgentVideoUpscaleGateway,
} from '@api/services/agent-orchestrator/gateway/agent-generation-gateway.interface';
import { ActivitySource, ModelCategory } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { IngredientSerializer } from '@genfeedai/serializers';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * In-process entrypoint to the video upscale routes. The upscale descriptor
 * mirrors `VideosUpscaleController.upscaleVideo` one-for-one, so credit
 * admission, the output hold and its settlement are the HTTP route's. The quote
 * reads the same price the route's quote endpoint returns.
 */
@Traced()
@Injectable()
export class AgentVideoUpscaleGatewayService
  implements IAgentVideoUpscaleGateway
{
  constructor(
    private readonly invoker: AgentEndpointInvoker,
    private readonly videoUpscaleQuoteService: VideoUpscaleQuoteService,
    private readonly videoUpscaleService: VideoUpscaleService,
  ) {}

  /** Mirrors `VideosUpscaleController.upscaleVideo` — `POST /v1/videos/:videoId/upscale`. */
  async upscaleVideo(
    input: AgentGenerationResourceInput,
  ): Promise<JsonApiSingleResponse> {
    return this.invoker.invoke<VideoEditDto, JsonApiSingleResponse>(
      {
        creditsConfig: {
          description: 'Video upscaling',
          settlement: 'completion',
          isBodyModelPriced: true,
          modelKey: MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE,
          source: ActivitySource.VIDEO_UPSCALE,
        },
        dto: VideoEditDto,
        handle: async ({ dto, request, user }) => {
          const upscaledVideo = await this.videoUpscaleService.upscaleVideo(
            request,
            user,
            input.resourceId,
            dto,
          );

          return serializeSingle(request, IngredientSerializer, upscaledVideo);
        },
        organizationModule: { moduleId: 'playground' },
        isSubscriptionCheckSkipped: true,
        hasCreditsInterceptor: true,
        hasRolesGuard: false,
        modelValidation: { category: ModelCategory.VIDEO_UPSCALE },
        originalUrl: `/v1/videos/${input.resourceId}/upscale`,
        params: { videoId: input.resourceId },
      },
      {
        ...input,
        // An upscale always yields one video. Only the upscale options reach
        // credit admission, so a stray `outputs` cannot move the reservation
        // away from the one-output quote (SingleOutputCreditsGuard on HTTP).
        body: {
          ...(input.body.model !== undefined
            ? { model: input.body.model }
            : {}),
          ...(input.body.targetFps !== undefined
            ? { targetFps: input.body.targetFps }
            : {}),
          ...(input.body.targetResolution !== undefined
            ? { targetResolution: input.body.targetResolution }
            : {}),
        },
      },
    );
  }

  /** Mirrors `VideosUpscaleQuoteController.findUpscaleQuote` — `GET /v1/videos/:videoId/upscale-quote`. */
  async quoteVideoUpscale(
    input: AgentVideoUpscaleQuoteInput,
  ): Promise<AgentVideoUpscaleQuote> {
    const model = await this.videoUpscaleService.resolveModel(input.model);
    const credits = await this.videoUpscaleQuoteService.quote(
      {
        allowedBrandIds: input.allowedBrandIds,
        organizationId: input.organizationId,
      },
      input.videoId,
      {
        model,
        targetFps: input.targetFps,
        targetResolution: input.targetResolution,
      },
    );

    return { credits, model };
  }
}
