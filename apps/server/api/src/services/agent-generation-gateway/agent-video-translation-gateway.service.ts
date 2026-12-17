import { TranslateVideoDto } from '@api/collections/videos/dto/translate-video.dto';
import { VideoTranslationService } from '@api/collections/videos/services/video-translation.service';
import { serializeCollection } from '@api/helpers/utils/response/response.util';
import { AgentEndpointInvoker } from '@api/services/agent-generation-gateway/agent-endpoint-invoker.service';
import type {
  AgentGenerationResourceInput,
  AgentVideoTranslationResponse,
  IAgentVideoTranslationGateway,
} from '@api/services/agent-orchestrator/gateway/agent-generation-gateway.interface';
import { MemberRole } from '@genfeedai/contracts';
import { VideoSerializer } from '@genfeedai/serializers';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * In-process entrypoint to the video translation route. The descriptor mirrors
 * `VideosTranslateController.translateVideo`, which declares no `@Credits`: the
 * service holds credits for each language itself.
 */
@Traced()
@Injectable()
export class AgentVideoTranslationGatewayService
  implements IAgentVideoTranslationGateway
{
  constructor(
    private readonly invoker: AgentEndpointInvoker,
    private readonly videoTranslationService: VideoTranslationService,
  ) {}

  /** Mirrors `VideosTranslateController.translateVideo` — `POST /v1/videos/:videoId/translate`. */
  async translateVideo(
    input: AgentGenerationResourceInput,
  ): Promise<AgentVideoTranslationResponse> {
    return this.invoker.invoke<
      TranslateVideoDto,
      AgentVideoTranslationResponse
    >(
      {
        dto: TranslateVideoDto,
        handle: async ({ dto, request, user }) => {
          const { unconfirmedIds, videos } =
            await this.videoTranslationService.translateVideo(
              user,
              input.resourceId,
              dto,
            );
          return {
            ...serializeCollection(request, VideoSerializer, { docs: videos }),
            unconfirmedIds,
          };
        },
        hasCreditsInterceptor: false,
        hasRolesGuard: true,
        isSubscriptionCheckSkipped: true,
        organizationModule: { moduleId: 'playground' },
        originalUrl: `/v1/videos/${input.resourceId}/translate`,
        params: { videoId: input.resourceId },
        requiredRoles: [MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR],
      },
      input,
    );
  }
}
