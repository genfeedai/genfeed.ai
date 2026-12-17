import { ActivitiesModule } from '@api/collections/activities/activities.module';
import { ArticlesModule } from '@api/collections/articles/articles.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { ImagesModule } from '@api/collections/images/images.module';
import { MembersModule } from '@api/collections/members/members.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { MusicsModule } from '@api/collections/musics/musics.module';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { VideoGenerationModule } from '@api/collections/videos/video-generation.module';
import { VideosModule } from '@api/collections/videos/videos.module';
import { VideosCoreModule } from '@api/collections/videos/videos-core.module';
import { VoicesModule } from '@api/collections/voices/voices.module';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { RequestContextModule } from '@api/common/request-context.module';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { ModelsGuard } from '@api/helpers/guards/models/models.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { SubscriptionGuard } from '@api/helpers/guards/subscription/subscription.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { AgentEndpointInvoker } from '@api/services/agent-generation-gateway/agent-endpoint-invoker.service';
import { AgentGenerationGatewayService } from '@api/services/agent-generation-gateway/agent-generation-gateway.service';
import { AgentVideoMergeGatewayService } from '@api/services/agent-generation-gateway/agent-video-merge-gateway.service';
import { AgentVideoTranslationGatewayService } from '@api/services/agent-generation-gateway/agent-video-translation-gateway.service';
import { AgentVideoUpscaleGatewayService } from '@api/services/agent-generation-gateway/agent-video-upscale-gateway.service';
import {
  AGENT_GENERATION_GATEWAY,
  AGENT_VIDEO_MERGE_GATEWAY,
  AGENT_VIDEO_TRANSLATION_GATEWAY,
  AGENT_VIDEO_UPSCALE_GATEWAY,
} from '@api/services/agent-orchestrator/gateway/agent-generation-gateway.interface';
import { ByokModule } from '@api/services/byok/byok.module';
import { NotificationsPublisherModule } from '@api/services/notifications/publisher/notifications-publisher.module';
import { ConfigModule } from '@libs/config/config.module';
import { Module } from '@nestjs/common';

/**
 * Wires the in-process generation gateway.
 *
 * The guards and the credits interceptor are provided here rather than imported
 * because Nest enhancers are per-module providers; these are the same classes
 * the HTTP controllers use, instantiated for in-process invocation.
 *
 * `AgentEndpointInvoker` is exported on purpose: every future in-process
 * gateway (non-generation endpoints included) reuses the one enforcement
 * sequence instead of restating it.
 */
@Module({
  exports: [
    AGENT_GENERATION_GATEWAY,
    AGENT_VIDEO_MERGE_GATEWAY,
    AGENT_VIDEO_TRANSLATION_GATEWAY,
    AGENT_VIDEO_UPSCALE_GATEWAY,
    AgentEndpointInvoker,
    AgentGenerationGatewayService,
    AgentVideoMergeGatewayService,
    AgentVideoTranslationGatewayService,
    AgentVideoUpscaleGatewayService,
  ],
  imports: [
    OrganizationModuleAccessModule,
    PlatformSettingsModule,
    ActivitiesModule,
    ArticlesModule,
    ByokModule,
    ConfigModule,
    CreditsModule,
    ImagesModule,
    MembersModule,
    ModelsModule,
    MusicsModule,
    NotificationsPublisherModule,
    OrganizationSettingsModule,
    RequestContextModule,
    VideoGenerationModule,
    VideosCoreModule,
    VideosModule,
    VoicesModule,
  ],
  providers: [
    AgentEndpointInvoker,
    AgentGenerationGatewayService,
    AgentVideoMergeGatewayService,
    AgentVideoTranslationGatewayService,
    AgentVideoUpscaleGatewayService,
    CreditsGuard,
    CreditsInterceptor,
    ModelsGuard,
    RolesGuard,
    SubscriptionGuard,
    {
      provide: AGENT_GENERATION_GATEWAY,
      useExisting: AgentGenerationGatewayService,
    },
    {
      provide: AGENT_VIDEO_MERGE_GATEWAY,
      useExisting: AgentVideoMergeGatewayService,
    },
    {
      provide: AGENT_VIDEO_TRANSLATION_GATEWAY,
      useExisting: AgentVideoTranslationGatewayService,
    },
    {
      provide: AGENT_VIDEO_UPSCALE_GATEWAY,
      useExisting: AgentVideoUpscaleGatewayService,
    },
  ],
})
export class AgentGenerationGatewayModule {}
