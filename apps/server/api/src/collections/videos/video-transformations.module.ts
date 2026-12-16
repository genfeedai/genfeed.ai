/**
 * Video Transformations Module
 * Handles video transformation operations: upscale, resize, gif, lip-sync, reframe, effects, edits,
 * plus the workflow-backed extend and identity-locked clip-chain runs.
 * Split from VideosModule to reduce circular dependencies.
 */
import { ActivitiesModule } from '@api/collections/activities/activities.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { MetadataModule } from '@api/collections/metadata/metadata.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { PersonasCoreModule } from '@api/collections/personas/personas-core.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { PromptsModule } from '@api/collections/prompts/prompts.module';
import { VideosClipChainController } from '@api/collections/videos/controllers/transformations/clip-chain/videos-clip-chain.controller';
import { VideosEditsController } from '@api/collections/videos/controllers/transformations/edits/videos-edits.controller';
import { VideosEffectsController } from '@api/collections/videos/controllers/transformations/effects/videos-effects.controller';
import { VideosExtendController } from '@api/collections/videos/controllers/transformations/extend/videos-extend.controller';
import { VideosGifController } from '@api/collections/videos/controllers/transformations/gif/videos-gif.controller';
import { VideosLipSyncController } from '@api/collections/videos/controllers/transformations/lip-sync/videos-lip-sync.controller';
import { VideosReframeController } from '@api/collections/videos/controllers/transformations/reframe/videos-reframe.controller';
import { VideosResizeController } from '@api/collections/videos/controllers/transformations/resize/videos-resize.controller';
import { VideosTranslateController } from '@api/collections/videos/controllers/transformations/translate/videos-translate.controller';
import { VideosUpscaleController } from '@api/collections/videos/controllers/transformations/upscale/videos-upscale.controller';
import { VideosUpscaleQuoteController } from '@api/collections/videos/controllers/transformations/upscale/videos-upscale-quote.controller';
import { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import { AvatarVideoModelService } from '@api/collections/videos/services/avatar-video-model.service';
import { VideoGenerationModule } from '@api/collections/videos/video-generation.module';
import { VideosModule } from '@api/collections/videos/videos.module';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { ModelsGuard } from '@api/helpers/guards/models/models.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { ByokModule } from '@api/services/byok/byok.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { FileQueueModule } from '@api/services/files-microservice/queue/file-queue.module';
import { HeyGenModule } from '@api/services/integrations/heygen/heygen.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { NotificationsPublisherModule } from '@api/services/notifications/publisher/notifications-publisher.module';
import { PromptBuilderModule } from '@api/services/prompt-builder/prompt-builder.module';
import { RouterModule } from '@api/services/router/router.module';
import { FailedGenerationModule } from '@api/shared/services/failed-generation/failed-generation.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    VideosClipChainController,
    VideosEditsController,
    VideosEffectsController,
    VideosExtendController,
    VideosGifController,
    VideosLipSyncController,
    VideosReframeController,
    VideosResizeController,
    VideosTranslateController,
    VideosUpscaleController,
    VideosUpscaleQuoteController,
  ],
  imports: [
    PlatformSettingsModule,
    // Data modules
    ActivitiesModule,
    // Utility modules
    ByokModule,
    CreditsModule,
    FailedGenerationModule,
    FileQueueModule,
    // Service modules
    FilesClientModule,
    HeyGenModule,
    IngredientsModule,
    MediaUrlsModule,
    MetadataModule,
    ModelsModule,
    NotificationsPublisherModule,
    PersonasCoreModule,
    PromptBuilderModule,
    PromptsModule,
    ReplicateModule,
    RouterModule,
    // Provides VideoTranslationService, VideoUpscaleService and VideoUpscaleQuoteService
    VideoGenerationModule,
    // Core video module for VideosService
    VideosModule,
    WorkflowsCoreModule,
  ],
  providers: [
    AvatarVideoBillingService,
    AvatarVideoModelService,
    CreditsGuard,
    CreditsInterceptor,
    ModelsGuard,
  ],
})
export class VideoTransformationsModule {}
