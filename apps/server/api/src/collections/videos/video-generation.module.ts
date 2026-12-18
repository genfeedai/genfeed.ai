/**
 * Video Generation Module
 * Handles AI video generation: avatar videos (HeyGen), batch interpolation.
 * Split from VideosModule to reduce circular dependencies.
 */
import { ActivitiesModule } from '@api/collections/activities/activities.module';
import { AssetsModule } from '@api/collections/assets/assets.module';
import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { MetadataModule } from '@api/collections/metadata/metadata.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { PersonasCoreModule } from '@api/collections/personas/personas-core.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { PromptsModule } from '@api/collections/prompts/prompts.module';
import { AvatarVideoController } from '@api/collections/videos/controllers/avatar-video.controller';
import { BatchInterpolationController } from '@api/collections/videos/controllers/batch-interpolation.controller';
import { AvatarSpeechService } from '@api/collections/videos/services/avatar-speech.service';
import { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import { AvatarVideoGenerationService } from '@api/collections/videos/services/avatar-video-generation.service';
import { AvatarVideoLifecycleService } from '@api/collections/videos/services/avatar-video-lifecycle.service';
import { AvatarVideoModelService } from '@api/collections/videos/services/avatar-video-model.service';
import { AvatarVideoReferenceService } from '@api/collections/videos/services/avatar-video-reference.service';
import { BatchInterpolationBillingService } from '@api/collections/videos/services/batch-interpolation-billing.service';
import { BatchInterpolationReferenceService } from '@api/collections/videos/services/batch-interpolation-reference.service';
import { VideoTranslationService } from '@api/collections/videos/services/video-translation.service';
import { VideoUpscaleService } from '@api/collections/videos/services/video-upscale.service';
import { VideoUpscaleQuoteService } from '@api/collections/videos/services/video-upscale-quote.service';
import { VideosCoreModule } from '@api/collections/videos/videos-core.module';
import { VoicesModule } from '@api/collections/voices/voices.module';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { ModelsGuard } from '@api/helpers/guards/models/models.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { QueuesModule } from '@api/queues/core/queues.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { FileQueueModule } from '@api/services/files-microservice/queue/file-queue.module';
import { ElevenLabsModule } from '@api/services/integrations/elevenlabs/elevenlabs.module';
import { HeyGenModule } from '@api/services/integrations/heygen/heygen.module';
import { ManagedInferenceRuntimeModule } from '@api/services/integrations/managed-inference-runtime/managed-inference-runtime.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { MediaVendorCostModule } from '@api/services/media-vendor-cost/media-vendor-cost.module';
import { NotificationsPublisherModule } from '@api/services/notifications/publisher/notifications-publisher.module';
import { PromptBuilderModule } from '@api/services/prompt-builder/prompt-builder.module';
import { RouterModule } from '@api/services/router/router.module';
import { WhisperModule } from '@api/services/whisper/whisper.module';
import { FailedGenerationModule } from '@api/shared/services/failed-generation/failed-generation.module';
import { ConfigModule } from '@libs/config/config.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [AvatarVideoController, BatchInterpolationController],
  exports: [
    AvatarVideoBillingService,
    AvatarVideoGenerationService,
    AvatarVideoModelService,
    VideoTranslationService,
    VideoUpscaleQuoteService,
    VideoUpscaleService,
  ],
  imports: [
    PersonasCoreModule,
    MediaUrlsModule,
    PlatformSettingsModule,
    // Core video module for VideosService
    VideosCoreModule,

    // Data modules
    ActivitiesModule,
    AssetsModule,
    BrandsCoreModule,
    ConfigModule,
    CreditsModule,
    IngredientsModule,
    MetadataModule,
    ModelsModule,
    PromptsModule,

    // Service modules
    ElevenLabsModule,
    FileQueueModule,
    FilesClientModule,
    ManagedInferenceRuntimeModule,
    HeyGenModule,
    MediaVendorCostModule,
    NotificationsPublisherModule,
    OrganizationSettingsModule,
    PromptBuilderModule,
    QueuesModule,
    ReplicateModule,
    RouterModule,
    VoicesModule,
    WhisperModule,

    // Utility modules
    ByokModule,
    FailedGenerationModule,
  ],
  providers: [
    AvatarSpeechService,
    AvatarVideoGenerationService,
    AvatarVideoBillingService,
    AvatarVideoLifecycleService,
    AvatarVideoModelService,
    AvatarVideoReferenceService,
    BatchInterpolationBillingService,
    BatchInterpolationReferenceService,
    CreditsGuard,
    CreditsInterceptor,
    ModelsGuard,
    VideoTranslationService,
    VideoUpscaleQuoteService,
    VideoUpscaleService,
  ],
})
export class VideoGenerationModule {}
