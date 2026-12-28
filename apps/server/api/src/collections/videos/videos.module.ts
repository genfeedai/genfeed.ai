import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
/**
 * Videos Module (Core)
 * Core video CRUD, captions, relationships, and upload functionality.
 * Transformation and generation controllers have been split into sub-modules.
 */
import { ActivitiesModule } from '@api/collections/activities/activities.module';
import { AssetsModule } from '@api/collections/assets/assets.module';
import { BookmarksModule } from '@api/collections/bookmarks/bookmarks.module';
import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { CaptionsModule } from '@api/collections/captions/captions.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { EvaluationReadModule } from '@api/collections/evaluations/evaluation-read.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { MetadataModule } from '@api/collections/metadata/metadata.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import { MusicsModule } from '@api/collections/musics/musics.module';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { PersonasCoreModule } from '@api/collections/personas/personas-core.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { PostsCoreModule } from '@api/collections/posts/posts-core.module';
import { PromptsModule } from '@api/collections/prompts/prompts.module';
import { TemplatesModule } from '@api/collections/templates/templates.module';
import { VideosCaptionsController } from '@api/collections/videos/controllers/captions/videos-captions.controller';
import { CrunVideoQuoteController } from '@api/collections/videos/controllers/crun-video-quote.controller';
import { VideosLiveSessionsController } from '@api/collections/videos/controllers/live-sessions/videos-live-sessions.controller';
import { VideosProvenanceController } from '@api/collections/videos/controllers/provenance/videos-provenance.controller';
import { VideosMergeController } from '@api/collections/videos/controllers/relationships/videos-merge.controller';
import { VideosRelationshipsController } from '@api/collections/videos/controllers/relationships/videos-relationships.controller';
import { VideosUploadController } from '@api/collections/videos/controllers/upload/videos-upload.controller';
import { VideosController } from '@api/collections/videos/controllers/videos.controller';
import { CrunVideoGenerationService } from '@api/collections/videos/services/crun-video-generation.service';
import { CrunVideoInputService } from '@api/collections/videos/services/crun-video-input.service';
import { CrunVideoPreviewQuoteService } from '@api/collections/videos/services/crun-video-preview-quote.service';
import { LiveSessionCreditsService } from '@api/collections/videos/services/live-session-credits.service';
import { BeatApiVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/beatapi-video-generation-provider.adapter';
import { FalVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/fal-video-generation-provider.adapter';
import { FliqVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/fliq-video-generation-provider.adapter';
import { HeyGenVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/heygen-video-generation-provider.adapter';
import { HiggsFieldVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/higgsfield-video-generation-provider.adapter';
import { KlingAiVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/klingai-video-generation-provider.adapter';
import { ReplicateVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/replicate-video-generation-provider.adapter';
import { VoyagerVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/voyager-video-generation-provider.adapter';
import { VideoExtensionExecutionService } from '@api/collections/videos/services/video-extension-execution.service';
import { VideoGenerationService } from '@api/collections/videos/services/video-generation.service';
import { VideoGenerationCompletionService } from '@api/collections/videos/services/video-generation-completion.service';
import { VideoGenerationCreditsService } from '@api/collections/videos/services/video-generation-credits.service';
import { VideoGenerationDispatchClaimService } from '@api/collections/videos/services/video-generation-dispatch-claim.service';
import { VideoGenerationExecutionService } from '@api/collections/videos/services/video-generation-execution.service';
import { VideoGenerationPreparationService } from '@api/collections/videos/services/video-generation-preparation.service';
import { VideoGenerationProviderDispatchService } from '@api/collections/videos/services/video-generation-provider-dispatch.service';
import { VideoMergeOrchestrationService } from '@api/collections/videos/services/video-merge-orchestration.service';
import { VideoProvenanceService } from '@api/collections/videos/services/video-provenance.service';
import { VideoReferenceUrlService } from '@api/collections/videos/services/video-reference-url.service';
import { VideosCoreModule } from '@api/collections/videos/videos-core.module';
import { VotesModule } from '@api/collections/votes/votes.module';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { WebhooksMediaModule } from '@api/endpoints/webhooks/webhooks-media.module';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { ModelsGuard } from '@api/helpers/guards/models/models.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { QueuesModule } from '@api/queues/core/queues.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { FileQueueModule } from '@api/services/files-microservice/queue/file-queue.module';
import { MediaPromptEnhancementModule } from '@api/services/harness/media-prompt-enhancement.module';
import { BeatApiModule } from '@api/services/integrations/beatapi/beatapi.module';
import { CrunCoreModule } from '@api/services/integrations/crun/crun-core.module';
import { ElevenLabsModule } from '@api/services/integrations/elevenlabs/elevenlabs.module';
import { FalModule } from '@api/services/integrations/fal/fal.module';
import { FliqModule } from '@api/services/integrations/fliq/fliq.module';
import { HeyGenModule } from '@api/services/integrations/heygen/heygen.module';
import { HiggsFieldModule } from '@api/services/integrations/higgsfield/higgsfield.module';
import { HiggsFieldService } from '@api/services/integrations/higgsfield/higgsfield.service';
import { KlingAIModule } from '@api/services/integrations/klingai/klingai.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { VoyagerModule } from '@api/services/integrations/voyager/voyager.module';
import { MediaGenerationReceiptsModule } from '@api/services/media-generation-receipts/media-generation-receipts.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { NotificationsPublisherModule } from '@api/services/notifications/publisher/notifications-publisher.module';
import { PromptBuilderModule } from '@api/services/prompt-builder/prompt-builder.module';
import { RouterModule } from '@api/services/router/router.module';
import { VideoStitchModule } from '@api/services/video-stitch/video-stitch.module';
import { WebhookClientModule } from '@api/services/webhook-client/webhook-client.module';
import { WhisperModule } from '@api/services/whisper/whisper.module';
import { FailedGenerationModule } from '@api/shared/services/failed-generation/failed-generation.module';
import { IngredientCompletionModule } from '@api/shared/services/poll-until/ingredient-completion.module';
import { PollUntilModule } from '@api/shared/services/poll-until/poll-until.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    CrunVideoQuoteController,
    VideosCaptionsController,
    VideosProvenanceController,
    // Core controllers only - transformations and generation in sub-modules
    VideosController,
    VideosLiveSessionsController,
    VideosRelationshipsController,
    VideosMergeController,
    VideosUploadController,
  ],
  exports: [
    VideoExtensionExecutionService,
    LiveSessionCreditsService,
    VideoGenerationCreditsService,
    VideoGenerationProviderDispatchService,
    VideoGenerationService,
    VideoMergeOrchestrationService,
    VideoProvenanceService,
    VideosCoreModule,
  ],
  imports: [
    PollUntilModule,
    BeatApiModule,
    FliqModule,
    VoyagerModule,
    BrandAccessModule,
    WorkflowsCoreModule,
    PersonasCoreModule,
    MediaUrlsModule,
    PlatformSettingsModule,
    CrunCoreModule,
    EvaluationReadModule,
    MediaGenerationReceiptsModule,
    MediaPromptEnhancementModule,
    VideosCoreModule,
    ActivitiesModule,
    AssetsModule,
    BookmarksModule,
    BrandsCoreModule,
    ByokModule,
    CaptionsModule,
    CreditsModule,
    ElevenLabsModule,
    FailedGenerationModule,
    FalModule,
    FileQueueModule,
    FilesClientModule,
    HeyGenModule,
    HiggsFieldModule,
    IngredientsModule,
    KlingAIModule,
    MetadataModule,
    ModelsModule,
    MusicsModule,
    NotificationsPublisherModule,
    OrganizationSettingsModule,
    IngredientCompletionModule,
    PostsCoreModule,
    PromptBuilderModule,
    PromptsModule,
    QueuesModule,
    ReplicateModule,
    RouterModule,
    TemplatesModule,
    VideoStitchModule,
    VotesModule,
    WebhookClientModule,
    WebhooksMediaModule,
    WhisperModule,
  ],
  providers: [
    BeatApiVideoGenerationProviderAdapter,
    FliqVideoGenerationProviderAdapter,
    VoyagerVideoGenerationProviderAdapter,
    VideoExtensionExecutionService,
    CrunVideoGenerationService,
    CrunVideoInputService,
    CrunVideoPreviewQuoteService,
    CreditsGuard,
    CreditsInterceptor,
    FalVideoGenerationProviderAdapter,
    HeyGenVideoGenerationProviderAdapter,
    {
      inject: [HiggsFieldService],
      provide: HiggsFieldVideoGenerationProviderAdapter,
      useFactory: (higgsFieldService: HiggsFieldService) =>
        new HiggsFieldVideoGenerationProviderAdapter(higgsFieldService),
    },
    KlingAiVideoGenerationProviderAdapter,
    LiveSessionCreditsService,
    ModelRegistrationService,
    ModelsGuard,
    ReplicateVideoGenerationProviderAdapter,
    VideoGenerationCompletionService,
    VideoGenerationCreditsService,
    VideoGenerationExecutionService,
    VideoGenerationDispatchClaimService,
    VideoGenerationPreparationService,
    VideoGenerationProviderDispatchService,
    VideoGenerationService,
    VideoMergeOrchestrationService,
    VideoProvenanceService,
    VideoReferenceUrlService,
  ],
})
export class VideosModule {}
