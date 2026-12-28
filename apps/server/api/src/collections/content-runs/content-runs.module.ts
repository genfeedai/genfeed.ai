import { AdCreativeMappingsModule } from '@api/collections/ad-creative-mappings/ad-creative-mappings.module';
import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { ContentIntelligenceModule } from '@api/collections/content-intelligence/content-intelligence.module';
import { AdMultiplierRunsController } from '@api/collections/content-runs/controllers/ad-multiplier-runs.controller';
import { BrandRemixGenerationController } from '@api/collections/content-runs/controllers/brand-remix-generation.controller';
import { ContentRunsController } from '@api/collections/content-runs/controllers/content-runs.controller';
import { StoryboardAssetBibleController } from '@api/collections/content-runs/controllers/storyboard-asset-bible.controller';
import { StoryboardReverseController } from '@api/collections/content-runs/controllers/storyboard-reverse.controller';
import { StoryboardRunsController } from '@api/collections/content-runs/controllers/storyboard-runs.controller';
import { StoryboardShotRendersController } from '@api/collections/content-runs/controllers/storyboard-shot-renders.controller';
import { AdMultiplierQuoteService } from '@api/collections/content-runs/services/ad-multiplier-quote.service';
import { AdMultiplierRunStoreService } from '@api/collections/content-runs/services/ad-multiplier-run-store.service';
import { AdMultiplierRunsService } from '@api/collections/content-runs/services/ad-multiplier-runs.service';
import { AdMultiplierSoundService } from '@api/collections/content-runs/services/ad-multiplier-sound.service';
import { AdMultiplierSweepService } from '@api/collections/content-runs/services/ad-multiplier-sweep.service';
import { BrandRemixGenerationService } from '@api/collections/content-runs/services/brand-remix-generation.service';
import { BrandRemixPersonaResolutionService } from '@api/collections/content-runs/services/brand-remix-persona-resolution.service';
import { BrandRemixRunExecutionService } from '@api/collections/content-runs/services/brand-remix-run-execution.service';
import { BrandRemixRunPaidDraftService } from '@api/collections/content-runs/services/brand-remix-run-paid-draft.service';
import { BrandRemixRunPersistenceService } from '@api/collections/content-runs/services/brand-remix-run-persistence.service';
import { BrandRemixRunPlanningService } from '@api/collections/content-runs/services/brand-remix-run-planning.service';
import { BrandRemixRunProviderDispatchService } from '@api/collections/content-runs/services/brand-remix-run-provider-dispatch.service';
import { BrandRemixRunReviewService } from '@api/collections/content-runs/services/brand-remix-run-review.service';
import { BrandRemixRunStateService } from '@api/collections/content-runs/services/brand-remix-run-state.service';
import { BrandRemixRunsService } from '@api/collections/content-runs/services/brand-remix-runs.service';
import {
  BRAND_REMIX_RUNTIME,
  systemBrandRemixRuntime,
} from '@api/collections/content-runs/services/brand-remix-runtime';
import { BrandRemixSceneService } from '@api/collections/content-runs/services/brand-remix-scene.service';
import { BrandRemixSceneAnalysisService } from '@api/collections/content-runs/services/brand-remix-scene-analysis.service';
import { BrandRemixSceneAssemblyService } from '@api/collections/content-runs/services/brand-remix-scene-assembly.service';
import { BrandRemixSceneBillingService } from '@api/collections/content-runs/services/brand-remix-scene-billing.service';
import { BrandRemixSceneGenerationService } from '@api/collections/content-runs/services/brand-remix-scene-generation.service';
import { BrandRemixSceneQuoteService } from '@api/collections/content-runs/services/brand-remix-scene-quote.service';
import { BrandRemixSceneSourceService } from '@api/collections/content-runs/services/brand-remix-scene-source.service';
import { BrandRemixSceneStoreService } from '@api/collections/content-runs/services/brand-remix-scene-store.service';
import { BrandRemixSceneWorkflowService } from '@api/collections/content-runs/services/brand-remix-scene-workflow.service';
import { BrandRemixSourceMediaService } from '@api/collections/content-runs/services/brand-remix-source-media.service';
import { BrandRemixSourceResolverService } from '@api/collections/content-runs/services/brand-remix-source-resolver.service';
import { ContentRunRecommendationsService } from '@api/collections/content-runs/services/content-run-recommendations.service';
import { ContentRunsService } from '@api/collections/content-runs/services/content-runs.service';
import { HeldVideoRenderService } from '@api/collections/content-runs/services/held-video-render.service';
import { PausedMetaCampaignDraftService } from '@api/collections/content-runs/services/paused-meta-campaign-draft.service';
import { PausedXAdsCampaignDraftService } from '@api/collections/content-runs/services/paused-x-ads-campaign-draft.service';
import { StoryboardARollService } from '@api/collections/content-runs/services/storyboard-a-roll.service';
import { StoryboardAnimaticVoiceService } from '@api/collections/content-runs/services/storyboard-animatic-voice.service';
import { StoryboardAssetBibleService } from '@api/collections/content-runs/services/storyboard-asset-bible.service';
import { StoryboardCharacterReplaceService } from '@api/collections/content-runs/services/storyboard-character-replace.service';
import { StoryboardJournalSweepService } from '@api/collections/content-runs/services/storyboard-journal-sweep.service';
import { StoryboardLongFormAssemblyService } from '@api/collections/content-runs/services/storyboard-long-form-assembly.service';
import { StoryboardLongFormEstimateService } from '@api/collections/content-runs/services/storyboard-long-form-estimate.service';
import { StoryboardLongFormTranslationService } from '@api/collections/content-runs/services/storyboard-long-form-translation.service';
import { StoryboardPlanDraftService } from '@api/collections/content-runs/services/storyboard-plan-draft.service';
import { StoryboardReferenceAnalysisService } from '@api/collections/content-runs/services/storyboard-reference-analysis.service';
import { StoryboardReversePlanService } from '@api/collections/content-runs/services/storyboard-reverse-plan.service';
import { StoryboardRunCapabilitiesService } from '@api/collections/content-runs/services/storyboard-run-capabilities.service';
import { StoryboardRunStoreService } from '@api/collections/content-runs/services/storyboard-run-store.service';
import { StoryboardRunsService } from '@api/collections/content-runs/services/storyboard-runs.service';
import { StoryboardShotQaService } from '@api/collections/content-runs/services/storyboard-shot-qa.service';
import { StoryboardShotRendersService } from '@api/collections/content-runs/services/storyboard-shot-renders.service';
import { StoryboardSlideshowPostService } from '@api/collections/content-runs/services/storyboard-slideshow-post.service';
import { StoryboardSourceService } from '@api/collections/content-runs/services/storyboard-source.service';
import { StoryboardStillsService } from '@api/collections/content-runs/services/storyboard-stills.service';
import { StoryboardVideoAssemblyService } from '@api/collections/content-runs/services/storyboard-video-assembly.service';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { EditorProjectsModule } from '@api/collections/editor-projects/editor-projects.module';
import { ImagesModule } from '@api/collections/images/images.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { PersonasCoreModule } from '@api/collections/personas/personas-core.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { PostsCoreModule } from '@api/collections/posts/posts-core.module';
import { TrendsModule } from '@api/collections/trends/trends.module';
import { VideoGenerationModule } from '@api/collections/videos/video-generation.module';
import { VideosModule } from '@api/collections/videos/videos.module';
import { VoicesModule } from '@api/collections/voices/voices.module';
import { VideoQaContinuityResolverService } from '@api/collections/workflows/services/video-qa-continuity-resolver.service';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { AdsResearchModule } from '@api/endpoints/ads-research/ads-research.module';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { ByokModule } from '@api/services/byok/byok.module';
import { ContentOptimizationModule } from '@api/services/content-optimization/content-optimization.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { FileQueueModule } from '@api/services/files-microservice/queue/file-queue.module';
import { ContentHarnessModule } from '@api/services/harness/harness.module';
import { HiggsFieldModule } from '@api/services/integrations/higgsfield/higgsfield.module';
import { LlmDispatcherModule } from '@api/services/integrations/llm/llm-dispatcher.module';
import { MetaAdsModule } from '@api/services/integrations/meta-ads/meta-ads.module';
import { OpenRouterModule } from '@api/services/integrations/openrouter/openrouter.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { XAdsModule } from '@api/services/integrations/x-ads/x-ads.module';
import { MediaPerceptionModule } from '@api/services/media-perception/media-perception.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { RouterModule } from '@api/services/router/router.module';
import { TextTaskModelModule } from '@api/services/text-task-model/text-task-model.module';
import { TurboRunModule } from '@api/services/turbo-run/turbo-run.module';
import { VideoRecipesModule } from '@api/services/video-recipes/video-recipes.module';
import { VideoStitchModule } from '@api/services/video-stitch/video-stitch.module';
import { WhisperModule } from '@api/services/whisper/whisper.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    AdMultiplierRunsController,
    StoryboardRunsController,
    StoryboardShotRendersController,
    StoryboardAssetBibleController,
    StoryboardReverseController,
    BrandRemixGenerationController,
    ContentRunsController,
  ],
  exports: [
    AdMultiplierRunsService,
    AdMultiplierSweepService,
    StoryboardRunsService,
    StoryboardStillsService,
    StoryboardShotRendersService,
    StoryboardAssetBibleService,
    StoryboardJournalSweepService,
    StoryboardShotQaService,
    StoryboardARollService,
    StoryboardLongFormAssemblyService,
    StoryboardVideoAssemblyService,
    StoryboardLongFormEstimateService,
    StoryboardLongFormTranslationService,
    StoryboardReversePlanService,
    StoryboardSlideshowPostService,
    BrandRemixSceneService,
    BrandRemixRunsService,
    ContentRunsService,
    ContentRunRecommendationsService,
  ],
  imports: [
    TextTaskModelModule,
    PersonasCoreModule,
    PlatformSettingsModule,
    PostsCoreModule,
    FileQueueModule,
    MediaPerceptionModule,
    MediaUrlsModule,
    LlmDispatcherModule,
    ReplicateModule,
    RouterModule,
    OpenRouterModule,
    WhisperModule,
    VideoStitchModule,
    AdsResearchModule,
    AdCreativeMappingsModule,
    TurboRunModule,
    BrandsCoreModule,
    ByokModule,
    ContentHarnessModule,
    ContentIntelligenceModule,
    CreditsModule,
    ContentOptimizationModule,
    FilesClientModule,
    HiggsFieldModule,
    ImagesModule,
    IngredientsModule,
    MetaAdsModule,
    ModelsModule,
    OrganizationSettingsModule,
    TrendsModule,
    VideoGenerationModule,
    VideosModule,
    VideoRecipesModule,
    VoicesModule,
    EditorProjectsModule,
    WorkflowsCoreModule,
    XAdsModule,
  ],
  providers: [
    AdMultiplierQuoteService,
    AdMultiplierRunStoreService,
    AdMultiplierRunsService,
    AdMultiplierSoundService,
    AdMultiplierSweepService,
    HeldVideoRenderService,
    StoryboardCharacterReplaceService,
    StoryboardPlanDraftService,
    StoryboardReferenceAnalysisService,
    StoryboardReversePlanService,
    StoryboardRunCapabilitiesService,
    StoryboardRunsService,
    StoryboardRunStoreService,
    StoryboardSourceService,
    StoryboardStillsService,
    StoryboardShotRendersService,
    StoryboardAssetBibleService,
    StoryboardJournalSweepService,
    StoryboardShotQaService,
    VideoQaContinuityResolverService,
    StoryboardARollService,
    StoryboardAnimaticVoiceService,
    StoryboardLongFormAssemblyService,
    StoryboardVideoAssemblyService,
    StoryboardLongFormEstimateService,
    StoryboardLongFormTranslationService,
    StoryboardSlideshowPostService,
    BrandRemixSceneService,
    BrandRemixSceneStoreService,
    BrandRemixSceneQuoteService,
    BrandRemixSceneSourceService,
    BrandRemixSceneWorkflowService,
    BrandRemixSceneAnalysisService,
    BrandRemixSceneGenerationService,
    BrandRemixSceneAssemblyService,
    BrandRemixSceneBillingService,
    BrandRemixPersonaResolutionService,
    BrandRemixSourceResolverService,
    BrandRemixSourceMediaService,
    BrandRemixRunPlanningService,
    BrandRemixRunPersistenceService,
    BrandRemixRunStateService,
    BrandRemixRunProviderDispatchService,
    BrandRemixGenerationService,
    BrandRemixRunExecutionService,
    BrandRemixRunReviewService,
    BrandRemixRunPaidDraftService,
    BrandRemixRunsService,
    ContentRunsService,
    ContentRunRecommendationsService,
    CreditsGuard,
    CreditsInterceptor,
    PausedMetaCampaignDraftService,
    PausedXAdsCampaignDraftService,
    { provide: BRAND_REMIX_RUNTIME, useValue: systemBrandRemixRuntime },
  ],
})
export class ContentRunsModule {}
