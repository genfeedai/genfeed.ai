import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { AgentStrategiesCoreModule } from '@api/collections/agent-strategies/agent-strategies-core.module';
import { AgentStrategyPerformanceModule } from '@api/collections/agent-strategies/agent-strategy-performance.module';
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { ModelsModule } from '@api/collections/models/models.module';
import { PersonasCoreModule } from '@api/collections/personas/personas-core.module';
import { DailyPublishingService } from '@api/collections/workflows/services/daily-publishing.service';
import { WorkflowFalOutputFinalizationService } from '@api/collections/workflows/services/workflow-fal-output-finalization.service';
import { WorkflowGenerationAdmissionPlanService } from '@api/collections/workflows/services/workflow-generation-admission-plan.service';
import { WorkflowMediaBillingPlanService } from '@api/collections/workflows/services/workflow-media-billing-plan.service';
import { WorkflowMediaCredentialRouteService } from '@api/collections/workflows/services/workflow-media-credential-route.service';
import { WorkflowMediaDispatchAdmissionService } from '@api/collections/workflows/services/workflow-media-dispatch-admission.service';
import { WorkflowMediaProviderPlanService } from '@api/collections/workflows/services/workflow-media-provider-plan.service';
import { WorkflowStoryExecutorRegistrarService } from '@api/collections/workflows/services/workflow-story-executor-registrar.service';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { WebhooksMediaModule } from '@api/endpoints/webhooks/webhooks-media.module';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { AgentEventRunService } from '@api/services/agent-event-run/agent-event-run.service';
import { AgentEventWaitService } from '@api/services/agent-event-run/agent-event-wait.service';
import { AgentRuntimeService } from '@api/services/agent-runtime/agent-runtime.service';
import { AgentThreadingCoreModule } from '@api/services/agent-threading/agent-threading-core.module';
import { BrandPublishPolicyModule } from '@api/services/brand-publish-policy/brand-publish-policy.module';
import { BrandedTextGenerationModule } from '@api/services/branded-text-generation/branded-text-generation.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { FalModule } from '@api/services/integrations/fal/fal.module';
import { MediaLocalizationModule } from '@api/services/media-localization/media-localization.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
/**
 * Workflows Module
 * Automation templates: reusable multi-step workflows, triggers (manual/auto),
dependency management, and workflow execution tracking.
 */

import { AdOptimizationAuditLogsModule } from '@api/collections/ad-optimization-audit-logs/ad-optimization-audit-logs.module';
import { AdOptimizationConfigsModule } from '@api/collections/ad-optimization-configs/ad-optimization-configs.module';
import { AdOptimizationRecommendationsModule } from '@api/collections/ad-optimization-recommendations/ad-optimization-recommendations.module';
import { AdPerformanceModule } from '@api/collections/ad-performance/ad-performance.module';
import { AgentGoalsModule } from '@api/collections/agent-goals/agent-goals.module';
import { AgentThreadsModule } from '@api/collections/agent-threads/agent-threads.module';
import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { CaptionsModule } from '@api/collections/captions/captions.module';
import { ContentLearningCoreModule } from '@api/collections/content-learning/content-learning-core.module';
import { ContentPerformanceModule } from '@api/collections/content-performance/content-performance.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { MetadataModule } from '@api/collections/metadata/metadata.module';
import { MusicsModule } from '@api/collections/musics/musics.module';
import { NewslettersModule } from '@api/collections/newsletters/newsletters.module';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { OutreachCampaignsCoreModule } from '@api/collections/outreach-campaigns/outreach-campaigns-core.module';
import { PostsModule } from '@api/collections/posts/posts.module';
import { ReplyBotConfigsModule } from '@api/collections/reply-bot-configs/reply-bot-configs.module';
import { SocialInboxModule } from '@api/collections/social-inbox/social-inbox.module';
import { SourcePostsModule } from '@api/collections/source-posts/source-posts.module';
import { TrendsModule } from '@api/collections/trends/trends.module';
import { VideoGenerationModule } from '@api/collections/videos/video-generation.module';
import { VideosModule } from '@api/collections/videos/videos.module';
import { WorkflowExecutionsModule } from '@api/collections/workflow-executions/workflow-executions.module';
import { WebhooksController } from '@api/collections/workflows/controllers/webhooks.controller';
import { WorkflowBatchController } from '@api/collections/workflows/controllers/workflow-batch.controller';
import { WorkflowBuilderController } from '@api/collections/workflows/controllers/workflow-builder.controller';
import { WorkflowCrudController } from '@api/collections/workflows/controllers/workflow-crud.controller';
import { WorkflowExecutionController } from '@api/collections/workflows/controllers/workflow-execution.controller';
import { WorkflowMarketplaceController } from '@api/collections/workflows/controllers/workflow-marketplace.controller';
import { WorkflowWebhookManagementController } from '@api/collections/workflows/controllers/workflow-webhook-management.controller';
import { FeaturedWorkflowsModule } from '@api/collections/workflows/featured-workflows.module';
import { ConnectedChannelWorkflowsListener } from '@api/collections/workflows/listeners/connected-channel-workflows.listener';
import { AdAutomationWorkflowService } from '@api/collections/workflows/services/ad-automation-workflow.service';
import { InstagramSocialAdapter } from '@api/collections/workflows/services/adapters/instagram-social.adapter';
import { SocialAdapterFactory } from '@api/collections/workflows/services/adapters/social-adapter.factory';
import { TwitterSocialAdapter } from '@api/collections/workflows/services/adapters/twitter-social.adapter';
import { YoutubeSocialAdapter } from '@api/collections/workflows/services/adapters/youtube-social.adapter';
import { AgentAutopilotScheduleService } from '@api/collections/workflows/services/agent-autopilot-schedule.service';
import { AgentAutopilotWorkflowService } from '@api/collections/workflows/services/agent-autopilot-workflow.service';
import { BatchWorkflowExecutionService } from '@api/collections/workflows/services/batch-workflow-execution.service';
import { BatchWorkflowResultsService } from '@api/collections/workflows/services/batch-workflow-results.service';
import { ContentLearningWorkflowService } from '@api/collections/workflows/services/content-learning-workflow.service';
import { ContentProductionWorkflowService } from '@api/collections/workflows/services/content-production-workflow.service';
import { LivestreamBotWorkflowService } from '@api/collections/workflows/services/livestream-bot-workflow.service';
import { OutreachCampaignDispatchWorkflowService } from '@api/collections/workflows/services/outreach-campaign-dispatch-workflow.service';
import { PaidCreativeResearchWorkflowService } from '@api/collections/workflows/services/paid-creative-research-workflow.service';
import { PublicToolUploadService } from '@api/collections/workflows/services/public-tool-upload.service';
import { ReplyPollingWorkflowService } from '@api/collections/workflows/services/reply-polling-workflow.service';
import { ReviewGateNotificationService } from '@api/collections/workflows/services/review-gate-notification.service';
import { SystemWorkflowCatalogService } from '@api/collections/workflows/services/system-workflow-catalog.service';
import { SystemWorkflowDefinitionRegistrarService } from '@api/collections/workflows/services/system-workflow-definition-registrar.service';
import { TrendNotificationWorkflowService } from '@api/collections/workflows/services/trend-notification-workflow.service';
import { VideoQaContinuityResolverService } from '@api/collections/workflows/services/video-qa-continuity-resolver.service';
import { WorkflowAgentEventExecutorRegistrarService } from '@api/collections/workflows/services/workflow-agent-event-executor-registrar.service';
import { WorkflowArtifactLifecycleService } from '@api/collections/workflows/services/workflow-artifact-lifecycle.service';
import { WorkflowAutomationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-automation-executor-registrar.service';
import { WorkflowContentExecutorRegistrarService } from '@api/collections/workflows/services/workflow-content-executor-registrar.service';
import { WorkflowCoreExecutorRegistrarService } from '@api/collections/workflows/services/workflow-core-executor-registrar.service';
import { WorkflowDelayRecoveryService } from '@api/collections/workflows/services/workflow-delay-recovery.service';
import { WorkflowEngineAdapterService } from '@api/collections/workflows/services/workflow-engine-adapter.service';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowEngineExecutorRegistryService } from '@api/collections/workflows/services/workflow-engine-executor-registry.service';
import { WorkflowExecutionAuthorizationService } from '@api/collections/workflows/services/workflow-execution-authorization.service';
import { WorkflowExecutionPurgeService } from '@api/collections/workflows/services/workflow-execution-purge.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { WorkflowFormatConverterService } from '@api/collections/workflows/services/workflow-format-converter.service';
import { WorkflowGenerationService } from '@api/collections/workflows/services/workflow-generation.service';
import { WorkflowInputAssetResolverService } from '@api/collections/workflows/services/workflow-input-asset-resolver.service';
import { WorkflowKnowledgeGroundingService } from '@api/collections/workflows/services/workflow-knowledge-grounding.service';
import { WorkflowLipSyncExecutorRegistrarService } from '@api/collections/workflows/services/workflow-lip-sync-executor-registrar.service';
import { WorkflowLipSyncFundingService } from '@api/collections/workflows/services/workflow-lip-sync-funding.service';
import { WorkflowMediaGenerationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-generation-executor-registrar.service';
import { WorkflowMediaProcessingExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-processing-executor-registrar.service';
import { WorkflowNodeClaimService } from '@api/collections/workflows/services/workflow-node-claim.service';
import { WorkflowNodeContinuationService } from '@api/collections/workflows/services/workflow-node-continuation.service';
import { WorkflowNodeContinuationCoordinatorService } from '@api/collections/workflows/services/workflow-node-continuation-coordinator.service';
import { WorkflowPostGenerationService } from '@api/collections/workflows/services/workflow-post-generation.service';
import { WorkflowReviewGateFeedbackService } from '@api/collections/workflows/services/workflow-review-gate-feedback.service';
import { WorkflowRunControlService } from '@api/collections/workflows/services/workflow-run-control.service';
import { WorkflowRunVariationsService } from '@api/collections/workflows/services/workflow-run-variations.service';
import { WorkflowSchedulerService } from '@api/collections/workflows/services/workflow-scheduler.service';
import { WorkflowSocialExecutorRegistrarService } from '@api/collections/workflows/services/workflow-social-executor-registrar.service';
import { WorkflowStepChargeService } from '@api/collections/workflows/services/workflow-step-charge.service';
import { WorkflowTemplateSeederService } from '@api/collections/workflows/services/workflow-template-seeder.service';
import { WorkflowTemplateSummaryService } from '@api/collections/workflows/services/workflow-template-summary.service';
import { WorkflowTrendPublishExecutorRegistrarService } from '@api/collections/workflows/services/workflow-trend-publish-executor-registrar.service';
import { WorkflowUpscaleFundingService } from '@api/collections/workflows/services/workflow-upscale-funding.service';
import { WorkflowVideoEffectExecutorRegistrarService } from '@api/collections/workflows/services/workflow-video-effect-executor-registrar.service';
import { WorkflowWebhookService } from '@api/collections/workflows/services/workflow-webhook.service';
import { YoutubeLongFormWorkflowService } from '@api/collections/workflows/services/youtube-long-form-workflow.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import {
  SYSTEM_WORKFLOW_CATALOG,
  SYSTEM_WORKFLOW_RUNNER,
  WORKFLOW_ENGINE_ADAPTER,
  WORKFLOW_EXECUTOR,
} from '@api/collections/workflows/workflows.tokens';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { MarketplaceIntegrationModule } from '@api/marketplace-integration/marketplace-integration.module';
import { HeygenPollQueueService } from '@api/queues/heygen-poll/heygen-poll-queue.service';
import { AutonomousPublishingModule } from '@api/services/autonomous-publishing/autonomous-publishing.module';
import { ContentEngineModule } from '@api/services/content-engine/content-engine.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { FileQueueModule } from '@api/services/files-microservice/queue/file-queue.module';
import { ContentHarnessModule } from '@api/services/harness/harness.module';
import { MediaPromptEnhancementModule } from '@api/services/harness/media-prompt-enhancement.module';
import { ElevenLabsModule } from '@api/services/integrations/elevenlabs/elevenlabs.module';
import { GoogleAdsModule } from '@api/services/integrations/google-ads/google-ads.module';
import { HeyGenModule } from '@api/services/integrations/heygen/heygen.module';
import { InstagramModule } from '@api/services/integrations/instagram/instagram.module';
import { LlmDispatcherModule } from '@api/services/integrations/llm/llm-dispatcher.module';
import { MetaAdsModule } from '@api/services/integrations/meta-ads/meta-ads.module';
import { OpenRouterModule } from '@api/services/integrations/openrouter/openrouter.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { TikTokAdsModule } from '@api/services/integrations/tiktok-ads/tiktok-ads.module';
import { TwitterModule } from '@api/services/integrations/twitter/twitter.module';
import { YoutubeModule } from '@api/services/integrations/youtube/youtube.module';
import { NotificationsModule } from '@api/services/notifications/notifications.module';
import { NotificationsPublisherModule } from '@api/services/notifications/publisher/notifications-publisher.module';
import { PaidCreativeResearchModule } from '@api/services/paid-creative-research/paid-creative-research.module';
import { PromptBuilderModule } from '@api/services/prompt-builder/prompt-builder.module';
import { ReplyBotModule } from '@api/services/reply-bot/reply-bot.module';
import { RouterModule } from '@api/services/router/router.module';
import { VideoStitchModule } from '@api/services/video-stitch/video-stitch.module';
import { WhisperModule } from '@api/services/whisper/whisper.module';
import { SharedModule } from '@api/shared/shared.module';
import { HEYGEN_POLL_QUEUE } from '@genfeedai/contracts/queue';
import { HttpModule } from '@nestjs/axios';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

@Module({
  // Order matters: controllers that own literal first-segment routes
  // (templates, marketplace, referencable, batch, nodes/*) are registered
  // before WorkflowCrudController so its `:workflowId` param route never
  // shadows them.
  controllers: [
    WorkflowBuilderController,
    WorkflowMarketplaceController,
    WorkflowExecutionController,
    WorkflowBatchController,
    WorkflowWebhookManagementController,
    WorkflowCrudController,
    WebhooksController,
  ],
  exports: [
    AgentEventRunService,
    AgentEventWaitService,
    BatchWorkflowExecutionService,
    WorkflowRunVariationsService,
    SYSTEM_WORKFLOW_CATALOG,
    SYSTEM_WORKFLOW_RUNNER,
    WORKFLOW_ENGINE_ADAPTER,
    WORKFLOW_EXECUTOR,
    SystemWorkflowCatalogService,
    // The runner and its queue are re-exported through WorkflowsCoreModule,
    // which owns them; Nest rejects re-exporting another module's provider.
    WorkflowsCoreModule,
    // The workflow execution processors drop expired sweeps through it.
    WorkflowExecutionsModule,
    WorkflowRunControlService,
    WorkflowSchedulerService,
    WorkflowTemplateSeederService,
    WorkflowTemplateSummaryService,
    WorkflowWebhookService,
    WorkflowEngineAdapterService,
    WorkflowExecutionAuthorizationService,
    WorkflowDelayRecoveryService,
    WorkflowExecutorService,
    PublicToolUploadService,
    WorkflowArtifactLifecycleService,
    WorkflowExecutionPurgeService,
    WorkflowNodeContinuationCoordinatorService,
    WorkflowNodeContinuationService,
    WorkflowFormatConverterService,
    WorkflowGenerationService,
    YoutubeLongFormWorkflowService,
  ],
  imports: [
    ActivityRecordingModule,
    BrandAccessModule,
    WebhooksMediaModule,
    OrganizationModuleAccessModule,
    PersonasCoreModule,
    MediaUrlsModule,
    AgentStrategyPerformanceModule,
    AgentStrategiesCoreModule,
    AgentThreadingCoreModule,
    WorkflowsCoreModule,
    FeaturedWorkflowsModule,
    MediaLocalizationModule,
    ByokModule,
    FalModule,
    ModelsModule,
    AdOptimizationAuditLogsModule,
    AdOptimizationConfigsModule,
    AdOptimizationRecommendationsModule,
    AdPerformanceModule,
    AgentGoalsModule,
    AgentThreadsModule,
    AutonomousPublishingModule,
    BrandedTextGenerationModule,
    BrandPublishPolicyModule,
    BrandsCoreModule,
    MediaPromptEnhancementModule,
    CaptionsModule,
    ContentEngineModule,
    ContentHarnessModule,
    ContentPerformanceModule,
    ContentLearningCoreModule,
    CredentialsCoreModule,
    CreditsModule,
    ElevenLabsModule,
    FileQueueModule,
    FilesClientModule,
    GoogleAdsModule,
    HeyGenModule,
    IngredientsModule,
    InstagramModule,
    MarketplaceIntegrationModule,
    MetaAdsModule,
    MetadataModule,
    MusicsModule,
    NewslettersModule,
    NotificationsModule,
    NotificationsPublisherModule,
    OpenRouterModule,
    OrganizationSettingsModule,
    OutreachCampaignsCoreModule,
    LlmDispatcherModule,
    PostsModule,
    PromptBuilderModule,
    ReplicateModule,
    ReplyBotConfigsModule,
    ReplyBotModule,
    RouterModule,
    SocialInboxModule,
    SourcePostsModule,
    SharedModule,
    TrendsModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    TwitterModule,
    TikTokAdsModule,
    YoutubeModule,
    VideoGenerationModule,
    VideosModule,
    VideoStitchModule,
    WhisperModule,
    WorkflowExecutionsModule,
    PaidCreativeResearchModule,

    BullModule.registerQueue({ name: HEYGEN_POLL_QUEUE }),
  ],
  providers: [
    WorkflowFalOutputFinalizationService,
    DailyPublishingService,
    AdAutomationWorkflowService,
    TwitterSocialAdapter,
    InstagramSocialAdapter,
    YoutubeSocialAdapter,
    SocialAdapterFactory,
    BatchWorkflowExecutionService,
    BatchWorkflowResultsService,
    WorkflowRunVariationsService,
    WorkflowInputAssetResolverService,
    WorkflowTemplateSummaryService,
    WorkflowEngineExecutorHelperService,
    WorkflowCoreExecutorRegistrarService,
    WorkflowSocialExecutorRegistrarService,
    WorkflowMediaProcessingExecutorRegistrarService,
    WorkflowStoryExecutorRegistrarService,
    WorkflowMediaCredentialRouteService,
    WorkflowMediaProviderPlanService,
    WorkflowMediaBillingPlanService,
    WorkflowGenerationAdmissionPlanService,
    WorkflowMediaDispatchAdmissionService,
    WorkflowMediaGenerationExecutorRegistrarService,
    WorkflowLipSyncFundingService,
    WorkflowLipSyncExecutorRegistrarService,
    WorkflowStepChargeService,
    WorkflowUpscaleFundingService,
    WorkflowKnowledgeGroundingService,
    WorkflowContentExecutorRegistrarService,
    WorkflowAgentEventExecutorRegistrarService,
    // A hired agent's runs started by trigger events (#10897). AgentRuntimeModule
    // imports this module, so the facade is provided here rather than imported.
    AgentRuntimeService,
    AgentStrategySpendService,
    AgentEventRunService,
    AgentEventWaitService,
    WorkflowPostGenerationService,
    WorkflowReviewGateFeedbackService,
    WorkflowAutomationExecutorRegistrarService,
    WorkflowTrendPublishExecutorRegistrarService,
    WorkflowVideoEffectExecutorRegistrarService,
    WorkflowEngineExecutorRegistryService,
    WorkflowEngineAdapterService,
    WorkflowExecutionAuthorizationService,
    WorkflowDelayRecoveryService,
    WorkflowExecutorService,
    HeygenPollQueueService,
    PublicToolUploadService,
    WorkflowArtifactLifecycleService,
    WorkflowExecutionPurgeService,
    WorkflowNodeClaimService,
    WorkflowNodeContinuationCoordinatorService,
    WorkflowNodeContinuationService,
    WorkflowFormatConverterService,
    WorkflowGenerationService,
    YoutubeLongFormWorkflowService,
    ReplyPollingWorkflowService,
    // SystemWorkflowDefinitionRegistrarService registers the automation graphs in
    // this process, and the runner refuses to boot with a graph whose executors
    // are unregistered — so the services backing those actions belong here.
    AgentAutopilotScheduleService,
    AgentAutopilotWorkflowService,
    ContentProductionWorkflowService,
    ContentLearningWorkflowService,
    TrendNotificationWorkflowService,
    LivestreamBotWorkflowService,
    OutreachCampaignDispatchWorkflowService,
    ReviewGateNotificationService,
    WorkflowRunControlService,
    WorkflowSchedulerService,
    SystemWorkflowCatalogService,
    {
      provide: SYSTEM_WORKFLOW_CATALOG,
      useExisting: SystemWorkflowCatalogService,
    },
    {
      provide: SYSTEM_WORKFLOW_RUNNER,
      useExisting: SystemWorkflowRunnerService,
    },
    {
      provide: WORKFLOW_ENGINE_ADAPTER,
      useExisting: WorkflowEngineAdapterService,
    },
    {
      provide: WORKFLOW_EXECUTOR,
      useExisting: WorkflowExecutorService,
    },
    SystemWorkflowDefinitionRegistrarService,
    WorkflowTemplateSeederService,
    ConnectedChannelWorkflowsListener,
    WorkflowWebhookService,
    PaidCreativeResearchWorkflowService,
    VideoQaContinuityResolverService,
  ],
})
export class WorkflowsModule {}
