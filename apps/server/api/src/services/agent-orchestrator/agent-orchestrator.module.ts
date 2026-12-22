import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { AgentCampaignsModule } from '@api/collections/agent-campaigns/agent-campaigns.module';
import { AgentGoalsModule } from '@api/collections/agent-goals/agent-goals.module';
import { AgentMemoriesModule } from '@api/collections/agent-memories/agent-memories.module';
import { AgentMessagesModule } from '@api/collections/agent-messages/agent-messages.module';
import { AgentPublishAuditsModule } from '@api/collections/agent-publish-audits/agent-publish-audits.module';
import { AgentStrategiesModule } from '@api/collections/agent-strategies/agent-strategies.module';
import { AgentThreadsModule } from '@api/collections/agent-threads/agent-threads.module';
import { AgentTransfersService } from '@api/collections/agent-transfers/services/agent-transfers.service';
import { AgentUntrustedContentAuditsModule } from '@api/collections/agent-untrusted-content-audits/agent-untrusted-content-audits.module';
import { ArticlesModule } from '@api/collections/articles/articles.module';
import { AvatarTwinsModule } from '@api/collections/avatar-twins/avatar-twins.module';
import { BotsModule } from '@api/collections/bots/bots.module';
import { BotsService } from '@api/collections/bots/services/bots.service';
import { BotsLivestreamService } from '@api/collections/bots/services/bots-livestream.service';
import { BrandInterviewModule } from '@api/collections/brands/brand-interview/brand-interview.module';
import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { ClipperProjectsCoreModule } from '@api/collections/clipper-projects/clipper-projects-core.module';
import { ContentIntelligenceModule } from '@api/collections/content-intelligence/content-intelligence.module';
import { ContentRunsModule } from '@api/collections/content-runs/content-runs.module';
import { ContextsModule } from '@api/collections/contexts/contexts.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { DashboardLayoutsModule } from '@api/collections/dashboard-layouts/dashboard-layouts.module';
import { EditorProjectsModule } from '@api/collections/editor-projects/editor-projects.module';
import { FoldersModule } from '@api/collections/folders/folders.module';
import { ImagesCoreModule } from '@api/collections/images/images-core.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { McpApprovalsModule } from '@api/collections/mcp-approvals/mcp-approvals.module';
import { MembersModule } from '@api/collections/members/members.module';
import { MembersService } from '@api/collections/members/services/members.service';
import { MetadataModule } from '@api/collections/metadata/metadata.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { NewsRadarModule } from '@api/collections/news-radar/news-radar.module';
import { NewsletterAnalyticsModule } from '@api/collections/newsletter-analytics/newsletter-analytics.module';
import { NewsletterSendsModule } from '@api/collections/newsletter-sends/newsletter-sends.module';
import { NewsletterSubscribersModule } from '@api/collections/newsletter-subscribers/newsletter-subscribers.module';
import { NewslettersModule } from '@api/collections/newsletters/newsletters.module';
import { OptimizersModule } from '@api/collections/optimizers/optimizers.module';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { OrganizationsCoreModule } from '@api/collections/organizations/organizations-core.module';
import { OrganizationLogoService } from '@api/collections/organizations/services/organization-logo.service';
import { OutlierLibraryModule } from '@api/collections/outlier-library/outlier-library.module';
import { OutliersCoreModule } from '@api/collections/outliers/outliers-core.module';
import { OutreachCampaignsModule } from '@api/collections/outreach-campaigns/outreach-campaigns.module';
import { PersonasCoreModule } from '@api/collections/personas/personas-core.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { PostGroupsModule } from '@api/collections/post-groups/post-groups.module';
import { PostGenerationModule } from '@api/collections/posts/post-generation.module';
import { PostsModule } from '@api/collections/posts/posts.module';
import { ReviewInboxCoreModule } from '@api/collections/review-inbox/review-inbox-core.module';
import { SchedulesModule } from '@api/collections/schedules/schedules.module';
import { SettingsModule } from '@api/collections/settings/settings.module';
import { SocialInboxModule } from '@api/collections/social-inbox/social-inbox.module';
import { SourcePostsModule } from '@api/collections/source-posts/source-posts.module';
import { TrendsModule } from '@api/collections/trends/trends.module';
import { UsersModule } from '@api/collections/users/users.module';
import { VideoGenerationModule } from '@api/collections/videos/video-generation.module';
import { VideosCoreModule } from '@api/collections/videos/videos-core.module';
import { VisualProjectRendererClientService } from '@api/collections/visual-projects/services/visual-project-renderer-client.service';
import { VisualProjectsCoreModule } from '@api/collections/visual-projects/visual-projects-core.module';
import { VoicesModule } from '@api/collections/voices/voices.module';
import { VotesModule } from '@api/collections/votes/votes.module';
import { WorkflowExecutionsModule } from '@api/collections/workflow-executions/workflow-executions.module';
import { WorkflowsModule } from '@api/collections/workflows/workflows.module';
import { CommonModule } from '@api/common/common.module';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { RequestContextModule } from '@api/common/request-context.module';
import { AdsResearchModule } from '@api/endpoints/ads-research/ads-research.module';
import { AiActionsModule } from '@api/endpoints/ai-actions/ai-actions.module';
import { AnalyticsModule } from '@api/endpoints/analytics/analytics.module';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { AgentArtifactReferenceService, SERVER_TOKENS } from '@api/index';
import { MarketplaceIntegrationModule } from '@api/marketplace-integration/marketplace-integration.module';
import { QueuesModule } from '@api/queues/core/queues.module';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { AgentMessageBusModule } from '@api/services/agent-campaign/agent-message-bus.module';
import { AgentContextAssemblyModule } from '@api/services/agent-context-assembly/agent-context-assembly.module';
import { AgentGenerationGatewayModule } from '@api/services/agent-generation-gateway/agent-generation-gateway.module';
import { AgentAutoModelResolverService } from '@api/services/agent-orchestrator/agent-auto-model-resolver.service';
import { AgentBrandContextController } from '@api/services/agent-orchestrator/agent-brand-context.controller';
import { AgentBrandContextSnapshotService } from '@api/services/agent-orchestrator/agent-brand-context-snapshot.service';
import { AgentCadenceExecutionService } from '@api/services/agent-orchestrator/agent-cadence-execution.service';
import { AgentCadenceMediaGenerationService } from '@api/services/agent-orchestrator/agent-cadence-media-generation.service';
import { AgentChatModelRegistryModule } from '@api/services/agent-orchestrator/agent-chat-model-registry.module';
import { AgentCodedMotionAvailabilityService } from '@api/services/agent-orchestrator/agent-coded-motion-availability.service';
import { AgentCompletionCardBuilderService } from '@api/services/agent-orchestrator/agent-completion-card-builder.service';
import { AgentEventContentGateBinderService } from '@api/services/agent-orchestrator/agent-event-content-gate-binder.service';
import { AgentGenerationDecisionService } from '@api/services/agent-orchestrator/agent-generation-decision.service';
import { AgentKnowledgeCitationService } from '@api/services/agent-orchestrator/agent-knowledge-citation.service';
import { AgentLocalTurnService } from '@api/services/agent-orchestrator/agent-local-turn.service';
import { AgentOrchestratorController } from '@api/services/agent-orchestrator/agent-orchestrator.controller';
import { AgentOrchestratorService } from '@api/services/agent-orchestrator/agent-orchestrator.service';
import { AgentOrchestratorContextService } from '@api/services/agent-orchestrator/agent-orchestrator-context.service';
import { AgentOrchestratorPlanModeService } from '@api/services/agent-orchestrator/agent-orchestrator-plan-mode.service';
import { AgentOrchestratorRecurringTaskService } from '@api/services/agent-orchestrator/agent-orchestrator-recurring-task.service';
import { AgentOrchestratorStreamLoopService } from '@api/services/agent-orchestrator/agent-orchestrator-stream-loop.service';
import { AgentOrchestratorSyncLoopService } from '@api/services/agent-orchestrator/agent-orchestrator-sync-loop.service';
import { AgentOrchestratorTurboRunService } from '@api/services/agent-orchestrator/agent-orchestrator-turbo-run.service';
import { AgentOrchestratorUiActionService } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action.service';
import { AgentOrchestratorUiActionBrandIdentityService } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action-brand-identity.service';
import { AgentOrchestratorUiActionConfirmedToolService } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action-confirmed-tool.service';
import { AgentOrchestratorUiActionFinalizerService } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action-finalizer.service';
import { AgentOrchestratorUiActionMutationService } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action-mutation.service';
import { AgentOrchestratorUiActionPlanService } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action-plan.service';
import { AgentScheduleApprovalController } from '@api/services/agent-orchestrator/agent-schedule-approval.controller';
import { AgentStreamEffectsService } from '@api/services/agent-orchestrator/agent-stream-effects.service';
import { AgentStreamPublisherModule } from '@api/services/agent-orchestrator/agent-stream-publisher.module';
import { AgentStudioHandoffController } from '@api/services/agent-orchestrator/agent-studio-handoff.controller';
import { AgentStudioHandoffService } from '@api/services/agent-orchestrator/agent-studio-handoff.service';
import { AgentStudioHandoffIdentityService } from '@api/services/agent-orchestrator/agent-studio-handoff-identity.service';
import { AgentThreadEventRecorderService } from '@api/services/agent-orchestrator/agent-thread-event-recorder.service';
import { AgentToolsController } from '@api/services/agent-orchestrator/agent-tools.controller';
import { AgentTurnAcceptanceService } from '@api/services/agent-orchestrator/agent-turn-acceptance.service';
import { AgentTurnRoundRunnerService } from '@api/services/agent-orchestrator/agent-turn-round-runner.service';
import { AgentTurnWorkflowExecutionService } from '@api/services/agent-orchestrator/agent-turn-workflow-execution.service';
import { AgentUntrustedContentGateService } from '@api/services/agent-orchestrator/agent-untrusted-content-gate.service';
import { AgentAdsResearchToolHandler } from '@api/services/agent-orchestrator/tools/agent-ads-research-tool-handler.service';
import { AgentAnalyticsToolHandler } from '@api/services/agent-orchestrator/tools/agent-analytics-tool-handler.service';
import { AgentAvatarTwinToolHandler } from '@api/services/agent-orchestrator/tools/agent-avatar-twin-tool-handler.service';
import { AgentBrandContentToolHandler } from '@api/services/agent-orchestrator/tools/agent-brand-content-tool-handler.service';
import { AgentBrandContextAskService } from '@api/services/agent-orchestrator/tools/agent-brand-context-ask.service';
import { AgentBrandContextToolHandler } from '@api/services/agent-orchestrator/tools/agent-brand-context-tool-handler.service';
import { AgentBrandInterviewToolHandler } from '@api/services/agent-orchestrator/tools/agent-brand-interview-tool-handler.service';
import { AgentBriefToolHandler } from '@api/services/agent-orchestrator/tools/agent-brief-tool-handler.service';
import { AgentCampaignToolHandler } from '@api/services/agent-orchestrator/tools/agent-campaign-tool-handler.service';
import { AgentClipperToolHandler } from '@api/services/agent-orchestrator/tools/agent-clipper-tool-handler.service';
import { AgentConnectionRequestService } from '@api/services/agent-orchestrator/tools/agent-connection-request.service';
import { AgentConnectionToolHandler } from '@api/services/agent-orchestrator/tools/agent-connection-tool-handler.service';
import { AgentDashboardToolHandler } from '@api/services/agent-orchestrator/tools/agent-dashboard-tool-handler.service';
import { AgentEditorToolHandler } from '@api/services/agent-orchestrator/tools/agent-editor-tool-handler.service';
import { AgentGenerationCostToolHandler } from '@api/services/agent-orchestrator/tools/agent-generation-cost-tool-handler.service';
import { AgentGenerationOptionsToolHandler } from '@api/services/agent-orchestrator/tools/agent-generation-options-tool-handler.service';
import { AgentGenerationScopeService } from '@api/services/agent-orchestrator/tools/agent-generation-scope.service';
import { AgentGenerationSettingsToolHandler } from '@api/services/agent-orchestrator/tools/agent-generation-settings-tool-handler.service';
import { AgentInstagramInspirationToolHandler } from '@api/services/agent-orchestrator/tools/agent-instagram-inspiration-tool-handler.service';
import { AgentKnowledgeToolHandler } from '@api/services/agent-orchestrator/tools/agent-knowledge-tool-handler.service';
import { AgentLibraryToolHandler } from '@api/services/agent-orchestrator/tools/agent-library-tool-handler.service';
import { AgentLivestreamToolHandler } from '@api/services/agent-orchestrator/tools/agent-livestream-tool-handler.service';
import { AgentMediaAssetGenerationService } from '@api/services/agent-orchestrator/tools/agent-media-asset-generation.service';
import { AgentMediaGenerationToolHandler } from '@api/services/agent-orchestrator/tools/agent-media-generation-tool-handler.service';
import { AgentMediaTextGenerationService } from '@api/services/agent-orchestrator/tools/agent-media-text-generation.service';
import { AgentMediaTransformService } from '@api/services/agent-orchestrator/tools/agent-media-transform.service';
import { AgentMediaTurboRunService } from '@api/services/agent-orchestrator/tools/agent-media-turbo-run.service';
import { AgentMemoryGoalsToolHandler } from '@api/services/agent-orchestrator/tools/agent-memory-goals-tool-handler.service';
import { AgentNewsToolHandler } from '@api/services/agent-orchestrator/tools/agent-news-tool-handler.service';
import { AgentNewsletterToolHandler } from '@api/services/agent-orchestrator/tools/agent-newsletter-tool-handler.service';
import { AgentOnboardingBrandSetupToolHandler } from '@api/services/agent-orchestrator/tools/agent-onboarding-brand-setup-tool-handler.service';
import { AgentOnboardingToolHandler } from '@api/services/agent-orchestrator/tools/agent-onboarding-tool-handler.service';
import { AgentPostTimeSuggestionService } from '@api/services/agent-orchestrator/tools/agent-post-time-suggestion.service';
import { AgentPrepBriefToolHandler } from '@api/services/agent-orchestrator/tools/agent-prep-brief-tool-handler.service';
import { AgentPrepareToolHandler } from '@api/services/agent-orchestrator/tools/agent-prepare-tool-handler.service';
import { AgentProactiveToolHandler } from '@api/services/agent-orchestrator/tools/agent-proactive-tool-handler.service';
import { AgentPublishToolHandler } from '@api/services/agent-orchestrator/tools/agent-publish-tool-handler.service';
import { AgentQualityToolHandler } from '@api/services/agent-orchestrator/tools/agent-quality-tool-handler.service';
import { AgentRepurposeToolHandler } from '@api/services/agent-orchestrator/tools/agent-repurpose-tool-handler.service';
import { AgentReviewToolHandler } from '@api/services/agent-orchestrator/tools/agent-review-tool-handler.service';
import { AgentRouteRewriteService } from '@api/services/agent-orchestrator/tools/agent-route-rewrite.service';
import { AgentScheduleApprovalService } from '@api/services/agent-orchestrator/tools/agent-schedule-approval.service';
import { AgentSpawnToolHandler } from '@api/services/agent-orchestrator/tools/agent-spawn-tool-handler.service';
import { AgentStoryboardToolHandler } from '@api/services/agent-orchestrator/tools/agent-storyboard-tool-handler.service';
import { AgentStoryboardVideoTool } from '@api/services/agent-orchestrator/tools/agent-storyboard-video-tool.service';
import { AgentStrategyScheduleAuthorityService } from '@api/services/agent-orchestrator/tools/agent-strategy-schedule-authority.service';
import { AgentThreadToolHandler } from '@api/services/agent-orchestrator/tools/agent-thread-tool-handler.service';
import { AgentToolCatalogHandler } from '@api/services/agent-orchestrator/tools/agent-tool-catalog-handler.service';
import { AgentToolConfirmationService } from '@api/services/agent-orchestrator/tools/agent-tool-confirmation.service';
import { AgentToolExecutorService } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentToolMutationAuthorizationService } from '@api/services/agent-orchestrator/tools/agent-tool-mutation-authorization.service';
import { AgentTransferToolHandler } from '@api/services/agent-orchestrator/tools/agent-transfer-tool-handler.service';
import { AgentTranslatePostToolHandler } from '@api/services/agent-orchestrator/tools/agent-translate-post-tool-handler.service';
import { AgentTrendsToolHandler } from '@api/services/agent-orchestrator/tools/agent-trends-tool-handler.service';
import { AgentVideoPieceGateService } from '@api/services/agent-orchestrator/tools/agent-video-piece-gate.service';
import { AgentVoiceToolHandler } from '@api/services/agent-orchestrator/tools/agent-voice-tool-handler.service';
import { AgentWorkObjectService } from '@api/services/agent-orchestrator/tools/agent-work-object.service';
import { AgentWorkflowToolCreateService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-create.service';
import { AgentWorkflowToolExecuteService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-execute.service';
import { AgentWorkflowToolHandler } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-handler.service';
import { AgentWorkflowToolInstallService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-install.service';
import { AgentWorkflowToolOfficialResolverService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-official-resolver.service';
import { AgentWorkspaceToolHandler } from '@api/services/agent-orchestrator/tools/agent-workspace-tool-handler.service';
import { AgentWritingModelService } from '@api/services/agent-orchestrator/tools/agent-writing-model.service';
import { AgentXActionsToolHandler } from '@api/services/agent-orchestrator/tools/agent-x-actions-tool-handler.service';
import { BriefStyleOptionsService } from '@api/services/agent-orchestrator/tools/brief-style-options.service';
import { ReferenceSceneReadService } from '@api/services/agent-orchestrator/tools/reference-scene-read.service';
import { AgentSourceIngestModule } from '@api/services/agent-source-ingest/agent-source-ingest.module';
import { AgentSpawnModule } from '@api/services/agent-spawn/agent-spawn.module';
import { AgentThreadingCoreModule } from '@api/services/agent-threading/agent-threading-core.module';
import { AutonomousPublishingModule } from '@api/services/autonomous-publishing/autonomous-publishing.module';
import { BrandCopyCheckModule } from '@api/services/brand-copy-check/brand-copy-check.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { CacheService } from '@api/services/cache/cache.service';
import { ChannelVideoModule } from '@api/services/channel-video/channel-video.module';
import { CollaborationAlertsModule } from '@api/services/collaboration-alerts/collaboration-alerts.module';
import { ContentQualityModule } from '@api/services/content-quality/content-quality.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { ContentHarnessModule } from '@api/services/harness/harness.module';
import { MediaPromptEnhancementModule } from '@api/services/harness/media-prompt-enhancement.module';
import { InstagramInspirationModule } from '@api/services/instagram-inspiration/instagram-inspiration.module';
import { FalModule } from '@api/services/integrations/fal/fal.module';
import { GoogleSearchConsoleModule } from '@api/services/integrations/google-search-console/google-search-console.module';
import { LlmDispatcherModule } from '@api/services/integrations/llm/llm-dispatcher.module';
import { OpenRouterModule } from '@api/services/integrations/openrouter/openrouter.module';
import { MediaReadinessModule } from '@api/services/media-readiness/media-readiness.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { RouterModule } from '@api/services/router/router.module';
import { ScriptGenerationService } from '@api/services/script-generation/script-generation.service';
import { SeoModule } from '@api/services/seo/seo.module';
import { SignupPrefillModule } from '@api/services/signup-prefill/signup-prefill.module';
import { SkillRuntimeModule } from '@api/services/skill-runtime/skill-runtime.module';
import { TextTaskModelModule } from '@api/services/text-task-model/text-task-model.module';
import { TurboRunModule } from '@api/services/turbo-run/turbo-run.module';
import { TypedDecisionsModule } from '@api/services/typed-decisions/typed-decisions.module';
import { UploadsModule } from '@api/services/uploads/uploads.module';
import { WhisperModule } from '@api/services/whisper/whisper.module';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ConfigModule } from '@libs/config/config.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { LoggerService } from '@libs/logger/logger.service';
import { Module } from '@nestjs/common';
import { AgentFalTransformService } from './tools/agent-fal-transform.service';

@Module({
  controllers: [
    AgentBrandContextController,
    AgentOrchestratorController,
    AgentStudioHandoffController,
    AgentScheduleApprovalController,
    AgentToolsController,
  ],
  exports: [
    AgentOrchestratorService,
    AgentTurnAcceptanceService,
    AgentWorkObjectService,
  ],
  imports: [
    SchedulesModule,
    TextTaskModelModule,
    BrandCopyCheckModule,
    BrandAccessModule,
    FilesClientModule,
    OpenRouterModule,
    WhisperModule,
    CommonModule,
    SignupPrefillModule,
    VisualProjectsCoreModule,
    PlatformSettingsModule,
    ActivityRecordingModule,
    CollaborationAlertsModule,
    MediaPromptEnhancementModule,
    AgentSourceIngestModule,
    ContextsModule,
    AgentCampaignsModule,
    AgentGoalsModule,
    AgentStrategiesModule,
    AgentContextAssemblyModule,
    AgentThreadsModule,
    AgentMemoriesModule,
    AgentPublishAuditsModule,
    AgentUntrustedContentAuditsModule,
    AgentMessageBusModule,
    AgentMessagesModule,
    AgentThreadingCoreModule,
    AiActionsModule,
    ContentHarnessModule,
    AdsResearchModule,
    AgentStreamPublisherModule,
    AgentGenerationGatewayModule,
    AnalyticsModule,
    GoogleSearchConsoleModule,
    ArticlesModule,
    AvatarTwinsModule,
    TurboRunModule,
    AutonomousPublishingModule,
    BrandInterviewModule,
    RequestContextModule,
    BrandsCoreModule,
    ClipperProjectsCoreModule,
    EditorProjectsModule,
    BotsModule,
    MembersModule,
    ModelsModule,
    OutreachCampaignsModule,
    ConfigModule,
    ContentIntelligenceModule,
    ContentQualityModule,
    CredentialsCoreModule,
    CreditsModule,
    OptimizersModule,
    DashboardLayoutsModule,
    FoldersModule,
    ImagesCoreModule,
    IngredientsModule,
    ByokModule,
    FalModule,
    UploadsModule,
    InstagramInspirationModule,
    LoggerModule,
    LlmDispatcherModule,
    MarketplaceIntegrationModule,
    McpApprovalsModule,
    MetadataModule,
    ChannelVideoModule,
    MediaReadinessModule,
    MediaUrlsModule,
    NewsletterAnalyticsModule,
    NewsletterSendsModule,
    NewsletterSubscribersModule,
    NewslettersModule,
    OrganizationSettingsModule,
    OrganizationsCoreModule,
    OutliersCoreModule,
    PersonasCoreModule,
    PostGenerationModule,
    PostGroupsModule,
    PostsModule,
    QueuesModule,
    SourcePostsModule,
    ReviewInboxCoreModule,
    SettingsModule,
    SocialInboxModule,
    NewsRadarModule,
    OutlierLibraryModule,
    TrendsModule,
    ContentRunsModule,
    OrganizationModuleAccessModule,
    UsersModule,
    VideoGenerationModule,
    VideosCoreModule,
    VoicesModule,
    VotesModule,
    WorkflowExecutionsModule,
    WorkflowsModule,
    AgentSpawnModule,
    AgentChatModelRegistryModule,
    SeoModule,
    SkillRuntimeModule,
    TypedDecisionsModule,
    RouterModule,
  ],
  providers: [
    AgentLocalTurnService,
    AgentBrandContextSnapshotService,
    AgentCodedMotionAvailabilityService,
    // VisualProjectsCoreModule does not export its renderer client. It only
    // reads configuration and calls the renderer, so it is provided here too.
    VisualProjectRendererClientService,
    AgentGenerationCostToolHandler,
    AgentGenerationOptionsToolHandler,
    AgentGenerationSettingsToolHandler,
    AgentVoiceToolHandler,
    AgentAvatarTwinToolHandler,
    AgentCompletionCardBuilderService,
    AgentAdsResearchToolHandler,
    AgentAutoModelResolverService,
    AgentAnalyticsToolHandler,
    AgentGenerationScopeService,
    AgentMediaAssetGenerationService,
    AgentMediaTurboRunService,
    AgentMediaGenerationToolHandler,
    AgentVideoPieceGateService,
    AgentMediaTextGenerationService,
    AgentWritingModelService,
    ScriptGenerationService,
    AgentMediaTransformService,
    AgentFalTransformService,
    AgentBrandContextAskService,
    AgentOnboardingBrandSetupToolHandler,
    AgentOnboardingToolHandler,
    AgentTransferToolHandler,
    AgentStrategyScheduleAuthorityService,
    AgentWorkflowToolCreateService,
    AgentWorkflowToolExecuteService,
    AgentWorkflowToolHandler,
    AgentWorkflowToolInstallService,
    AgentWorkflowToolOfficialResolverService,
    AgentBrandContentToolHandler,
    AgentBrandContextToolHandler,
    AgentBriefToolHandler,
    BriefStyleOptionsService,
    ReferenceSceneReadService,
    AgentKnowledgeToolHandler,
    AgentBrandInterviewToolHandler,
    RolesGuard,
    AgentPrepareToolHandler,
    AgentPrepBriefToolHandler,
    AgentClipperToolHandler,
    AgentEditorToolHandler,
    AgentSpawnToolHandler,
    AgentToolCatalogHandler,
    AgentCampaignToolHandler,
    AgentLivestreamToolHandler,
    AgentConnectionRequestService,
    AgentConnectionToolHandler,
    AgentDashboardToolHandler,
    AgentInstagramInspirationToolHandler,
    AgentXActionsToolHandler,
    AgentThreadToolHandler,
    AgentMemoryGoalsToolHandler,
    AgentLibraryToolHandler,
    AgentNewsletterToolHandler,
    AgentPostTimeSuggestionService,
    AgentProactiveToolHandler,
    AgentPublishToolHandler,
    AgentRepurposeToolHandler,
    AgentTranslatePostToolHandler,
    AgentQualityToolHandler,
    AgentReviewToolHandler,
    AgentStoryboardToolHandler,
    AgentStoryboardVideoTool,
    AgentNewsToolHandler,
    AgentTrendsToolHandler,
    AgentWorkspaceToolHandler,
    OrganizationLogoService,
    AgentOrchestratorTurboRunService,
    AgentOrchestratorContextService,
    AgentOrchestratorPlanModeService,
    AgentOrchestratorRecurringTaskService,
    AgentOrchestratorService,
    AgentOrchestratorStreamLoopService,
    AgentOrchestratorSyncLoopService,
    AgentOrchestratorUiActionBrandIdentityService,
    AgentOrchestratorUiActionConfirmedToolService,
    AgentGenerationDecisionService,
    AgentOrchestratorUiActionMutationService,
    AgentOrchestratorUiActionFinalizerService,
    AgentOrchestratorUiActionPlanService,
    AgentOrchestratorUiActionService,
    AgentRouteRewriteService,
    AgentStreamEffectsService,
    AgentStudioHandoffIdentityService,
    AgentStudioHandoffService,
    AgentThreadEventRecorderService,
    AgentTurnAcceptanceService,
    AgentToolExecutorService,
    AgentScheduleApprovalService,
    AgentToolMutationAuthorizationService,
    AgentWorkObjectService,
    {
      inject: [LoggerService, CacheService],
      provide: AgentToolConfirmationService,
      useFactory: (loggerService: LoggerService, cacheService: CacheService) =>
        new AgentToolConfirmationService(loggerService, cacheService),
    },
    AgentKnowledgeCitationService,
    AgentTurnRoundRunnerService,
    AgentTurnWorkflowExecutionService,
    AgentCadenceExecutionService,
    AgentCadenceMediaGenerationService,
    AgentUntrustedContentGateService,
    AgentEventContentGateBinderService,
    {
      provide: 'AGENT_BRANDS_SERVICE',
      useExisting: BrandsService,
    },
    {
      provide: 'AGENT_MEMBERS_SERVICE',
      useExisting: MembersService,
    },
    {
      provide: 'AGENT_BOTS_SERVICE',
      useExisting: BotsService,
    },
    {
      provide: 'AGENT_BOTS_LIVESTREAM_SERVICE',
      useExisting: BotsLivestreamService,
    },
    // AgentTransfersService lives in the @api tier and its own module already
    // imports AgentOrchestratorModule for AgentTurnAcceptanceService, so
    // importing AgentTransfersModule here would form a cycle. It is a
    // stateless service, so it is duplicate-provided in this branch of the
    // module graph instead — the same pattern already used for
    // AgentTurnAcceptanceService across agent-orchestrator.module.ts and
    // workers-domain.module.ts.
    AgentArtifactReferenceService,
    AgentTransfersService,
    { provide: SERVER_TOKENS.logger, useExisting: LoggerService },
    { provide: SERVER_TOKENS.prisma, useExisting: PrismaService },
    {
      provide: 'AGENT_TRANSFERS_SERVICE',
      useExisting: AgentTransfersService,
    },
  ],
})
export class AgentOrchestratorModule {}
