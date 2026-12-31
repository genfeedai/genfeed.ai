import { BrandRelocationJobsModule } from '@api/collections/brands/brand-relocation-jobs.module';
import { ContextEmbeddingCoreModule } from '@api/collections/contexts/context-embedding-core.module';
import { PostGenerationModule } from '@api/collections/posts/post-generation.module';
import { VisualProjectsCoreModule } from '@api/collections/visual-projects/visual-projects-core.module';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { VideoProviderPollModule } from '@api/queues/video-provider-poll/video-provider-poll.module';
import { LlmDispatcherModule } from '@api/services/integrations/llm/llm-dispatcher.module';
import { AccountGenerationProcessor } from '@workers/processors/api/queues/account-generation/account-generation.processor';
import { BrandRelocationProcessor } from '@workers/processors/api/queues/brand-relocation/brand-relocation.processor';
import { ContextEmbeddingProcessor } from '@workers/processors/api/queues/context-embedding/context-embedding.processor';
import { CredentialRefreshProcessor } from '@workers/processors/api/queues/credential-refresh/credential-refresh.processor';
import { EventPurchaseProcessor } from '@workers/processors/api/queues/event-purchase/event-purchase.processor';
import { LlmCostSettlementProcessor } from '@workers/processors/api/queues/llm-cost-settlement/llm-cost-settlement.processor';
import { VideoProviderPollProcessor } from '@workers/processors/api/queues/video-provider-poll/video-provider-poll.processor';
/**
 * Processors Module (Workers)
 *
 * Registers all BullMQ @Processor classes that were previously running
 * inside the API process. Moving them here ensures the API only serves
 * HTTP traffic while workers handle background job processing.
 *
 * Issue: #84
 */

import { AgentCampaignsModule } from '@api/collections/agent-campaigns/agent-campaigns.module';
import { AgentStrategiesModule } from '@api/collections/agent-strategies/agent-strategies.module';
import { ArticlesModule } from '@api/collections/articles/articles.module';
import { ClipperProjectsCoreModule } from '@api/collections/clipper-projects/clipper-projects-core.module';
import { ContentPerformanceModule } from '@api/collections/content-performance/content-performance.module';
import { ContentRunsModule } from '@api/collections/content-runs/content-runs.module';
import { ContextsModule } from '@api/collections/contexts/contexts.module';
import { CreativePatternsModule } from '@api/collections/creative-patterns/creative-patterns.module';
import { CredentialsModule } from '@api/collections/credentials/credentials.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { ImagesModule } from '@api/collections/images/images.module';
import { InsightsModule } from '@api/collections/insights/insights.module';
import { MetadataModule } from '@api/collections/metadata/metadata.module';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { OrganizationsModule } from '@api/collections/organizations/organizations.module';
import { BreakoutGenerationModule } from '@api/collections/outliers/breakout-generation.module';
import { BreakoutRepurposeDraftsModule } from '@api/collections/outliers/breakout-repurpose-drafts.module';
import { OutreachCampaignsModule } from '@api/collections/outreach-campaigns/outreach-campaigns.module';
import { PostsModule } from '@api/collections/posts/posts.module';
import { ReplyBotConfigsModule } from '@api/collections/reply-bot-configs/reply-bot-configs.module';
import { ScheduledConversationsCoreModule } from '@api/collections/scheduled-conversations/scheduled-conversations-core.module';
import { SocialInboxModule } from '@api/collections/social-inbox/social-inbox.module';
import { SocialSourcesModule } from '@api/collections/social-sources/social-sources.module';
import { VoicesModule } from '@api/collections/voices/voices.module';
import { WorkflowExecutionsModule } from '@api/collections/workflow-executions/workflow-executions.module';
import { WorkflowsModule } from '@api/collections/workflows/workflows.module';
import { Models3dBuildService } from '@api/endpoints/v1/models3d/services/models3d-build.service';
import { HeygenPollModule } from '@api/queues/heygen-poll/heygen-poll.module';
import { HiggsFieldPollModule } from '@api/queues/higgsfield-poll/higgsfield-poll.module';
import { ReplicatePollModule } from '@api/queues/replicate-poll/replicate-poll.module';
import { VoyagerPollModule } from '@api/queues/voyager-poll/voyager-poll.module';
import { AgentCampaignOrchestratorModule } from '@api/services/agent-campaign/agent-campaign-orchestrator.module';
import { AgentOrchestratorModule } from '@api/services/agent-orchestrator/agent-orchestrator.module';
import { AgentStreamPublisherModule } from '@api/services/agent-orchestrator/agent-stream-publisher.module';
import { AiInfluencerModule } from '@api/services/ai-influencer/ai-influencer.module';
import { BrandValidationReceiptModule } from '@api/services/brand-validation/brand-validation-receipt.module';
import { CampaignModule } from '@api/services/campaign/campaign.module';
import { ContentOptimizationModule } from '@api/services/content-optimization/content-optimization.module';
import { ContentOrchestrationModule } from '@api/services/content-orchestration/content-orchestration.module';
import { TelegramDistributionModule } from '@api/services/distribution/telegram/telegram-distribution.module';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { LifecycleEmailsModule } from '@api/services/lifecycle-emails/lifecycle-emails.module';
import { LowCreditThresholdModule } from '@api/services/low-credit-threshold/low-credit-threshold.module';
import { MediaVisionEvaluationModule } from '@api/services/media-assessment/media-vision-evaluation.module';
import { MediaPerceptionModule } from '@api/services/media-perception/media-perception.module';
import { MediaTextDecisionsModule } from '@api/services/media-text-decisions/media-text-decisions.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { ModerationModule } from '@api/services/moderation/moderation.module';
import { NotificationsModule } from '@api/services/notifications/notifications.module';
import { PublicClipperToolStoreModule } from '@api/services/public-clipper-tool/public-clipper-tool-store.module';
import { ReplyBotModule } from '@api/services/reply-bot/reply-bot.module';
import { SignupPrefillModule } from '@api/services/signup-prefill/signup-prefill.module';
import { SkillWorkflowModule } from '@api/services/skill-executor/skill-executor.module';
import { TaskOrchestrationModule } from '@api/services/task-orchestration/task-orchestration.module';
import { TurboContentModule } from '@api/services/turbo-content/turbo-content.module';
import { TurboRunModule } from '@api/services/turbo-run/turbo-run.module';
import { VideoCompletionCoreModule } from '@api/services/video-completion/video-completion-core.module';
import { WebhookClientModule } from '@api/services/webhook-client/webhook-client.module';
import { WhisperModule } from '@api/services/whisper/whisper.module';
import { ConfigModule } from '@libs/config/config.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { HttpModule } from '@nestjs/axios';
import { forwardRef, Module } from '@nestjs/common';
import { CronCredentialsModule } from '@workers/crons/credentials/cron.credentials.module';
import { CronPostsModule } from '@workers/crons/posts/cron.posts.module';
import { AgentTurnWorkflowProcessor } from '@workers/processors/api/collections/workflows/services/agent-turn-workflow.processor';
import { BackgroundSystemWorkflowProcessor } from '@workers/processors/api/collections/workflows/services/background-system-workflow.processor';
import { PlatformSystemWorkflowProcessor } from '@workers/processors/api/collections/workflows/services/platform-system-workflow.processor';
import { ScheduledPublishWorkflowProcessor } from '@workers/processors/api/collections/workflows/services/scheduled-publish-workflow.processor';
import { WorkflowExecutionProcessor as CollectionsWorkflowExecutionProcessor } from '@workers/processors/api/collections/workflows/services/workflow-execution.processor';
import { BrandVisionProcessor } from '@workers/processors/api/queues/brand-vision/brand-vision.processor';
import { CreditDeductionProcessor } from '@workers/processors/api/queues/credit-deduction/credit-deduction.processor';
import { HeygenPollProcessor } from '@workers/processors/api/queues/heygen-poll/heygen-poll.processor';
import { HiggsFieldPollProcessor } from '@workers/processors/api/queues/higgsfield-poll/higgsfield-poll.processor';
import { ImageGenerationProcessor } from '@workers/processors/api/queues/image-generation/image-generation.processor';
import { InstagramCommentDmProcessor } from '@workers/processors/api/queues/instagram-comment-dm/instagram-comment-dm.processor';
import { MediaDeliveryProcessor } from '@workers/processors/api/queues/media-delivery.processor';
import { MediaModerationProcessor } from '@workers/processors/api/queues/media-moderation/media-moderation.processor';
import { MediaPerceptionProcessor } from '@workers/processors/api/queues/media-perception/media-perception.processor';
import { NotificationDeliveryProcessor } from '@workers/processors/api/queues/notification-delivery/notification-delivery.processor';
import { NotificationDeliveryRecoveryModule } from '@workers/processors/api/queues/notification-delivery/notification-delivery-recovery.module';
import { ReplicatePollProcessor } from '@workers/processors/api/queues/replicate-poll/replicate-poll.processor';
import { ReplicateWebhookProcessor } from '@workers/processors/api/queues/replicate-webhook/replicate-webhook.processor';
import { TurboRewriteProcessor } from '@workers/processors/api/queues/turbo-rewrite/turbo-rewrite.processor';
import { VideoCompletionProcessor } from '@workers/processors/api/queues/video-completion/video-completion.processor';
import { VoyagerPollProcessor } from '@workers/processors/api/queues/voyager-poll/voyager-poll.processor';
import { WebhookClientProcessor } from '@workers/processors/api/services/webhook-client/webhook-client.processor';
import { WorkersQueuesModule } from '@workers/queues/queues.module';
import { AdsServicesModule } from '@workers/services/ads-services.module';
import { PublishProviderGateService } from '@workers/services/publish-provider-gate.service';
import { SocialIntegrationsModule } from '@workers/services/social-integrations.module';

@Module({
  imports: [
    ContextEmbeddingCoreModule,
    BrandRelocationJobsModule,
    PostGenerationModule,
    VisualProjectsCoreModule,
    LlmDispatcherModule,
    // Infrastructure
    LoggerModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    WorkersQueuesModule,
    NotificationDeliveryRecoveryModule,
    forwardRef(() => CronPostsModule),
    CronCredentialsModule,
    // Config
    forwardRef(() => ConfigModule),
    // Collection modules (provide services injected by processors)
    AdsServicesModule,
    SocialIntegrationsModule,
    forwardRef(() => AgentCampaignsModule),
    forwardRef(() => AgentStrategiesModule),
    forwardRef(() => ArticlesModule),
    forwardRef(() => ClipperProjectsCoreModule),
    forwardRef(() => ContentPerformanceModule),
    forwardRef(() => ContentRunsModule),
    forwardRef(() => ContextsModule),
    // Registers the system-only breakout response executor the API enqueues.
    BreakoutGenerationModule,
    // Collections run here too, so opt-in breakout drafts follow them (#13088).
    BreakoutRepurposeDraftsModule,
    forwardRef(() => SocialSourcesModule),
    forwardRef(() => CreativePatternsModule),
    forwardRef(() => CredentialsModule),
    forwardRef(() => CreditsModule),
    ImagesModule,
    forwardRef(() => InsightsModule),
    forwardRef(() => OrganizationsModule),
    forwardRef(() => OrganizationSettingsModule),
    forwardRef(() => OutreachCampaignsModule),
    forwardRef(() => PostsModule),
    PublicClipperToolStoreModule,
    forwardRef(() => ReplyBotConfigsModule),
    forwardRef(() => SocialInboxModule),
    forwardRef(() => VoicesModule),
    forwardRef(() => WorkflowExecutionsModule),
    forwardRef(() => WorkflowsModule),
    // The workflow-execution processor runs `scheduled-conversation-fire` jobs.
    forwardRef(() => ScheduledConversationsCoreModule),
    forwardRef(() => AgentCampaignOrchestratorModule),
    forwardRef(() => AgentOrchestratorModule),
    AgentStreamPublisherModule,
    forwardRef(() => AiInfluencerModule),
    forwardRef(() => TurboContentModule),
    forwardRef(() => TurboRunModule),
    forwardRef(() => CampaignModule),
    forwardRef(() => ContentOptimizationModule),
    forwardRef(() => ContentOrchestrationModule),
    forwardRef(() => LifecycleEmailsModule),
    MediaPerceptionModule,
    MediaUrlsModule,
    ModerationModule,
    // Owns the brand vision queue's consumer dependencies: receipt revalidation.
    BrandValidationReceiptModule,
    MediaVisionEvaluationModule,
    MediaTextDecisionsModule,
    forwardRef(() => NotificationsModule),
    forwardRef(() => ReplyBotModule),
    LowCreditThresholdModule,
    forwardRef(() => SignupPrefillModule),
    forwardRef(() => SkillWorkflowModule),
    forwardRef(() => TaskOrchestrationModule),
    forwardRef(() => HeygenPollModule),
    HiggsFieldPollModule,
    VoyagerPollModule,
    VideoProviderPollModule,
    ReplicatePollModule,
    VideoCompletionCoreModule,
    // The GLB build step of a 3D render chains off the replicate poll worker.
    FilesClientModule,
    MetadataModule,
    forwardRef(() => TelegramDistributionModule),
    forwardRef(() => WebhookClientModule),
    forwardRef(() => WhisperModule),
  ],
  providers: [
    ContextEmbeddingProcessor,
    BrandRelocationProcessor,
    CredentialRefreshProcessor,
    AccountGenerationProcessor,
    TurboRewriteProcessor,
    CreditDeductionProcessor,
    EventPurchaseProcessor,
    LlmCostSettlementProcessor,
    HeygenPollProcessor,
    HiggsFieldPollProcessor,
    VoyagerPollProcessor,
    VideoProviderPollProcessor,
    ImageGenerationProcessor,
    InstagramCommentDmProcessor,
    ReplicatePollProcessor,
    ReplicateWebhookProcessor,
    Models3dBuildService,
    NotificationDeliveryProcessor,
    MediaPerceptionProcessor,
    MediaDeliveryProcessor,
    MediaModerationProcessor,
    BrandVisionProcessor,
    VideoCompletionProcessor,

    WebhookClientProcessor,

    CollectionsWorkflowExecutionProcessor,
    PlatformSystemWorkflowProcessor,
    BackgroundSystemWorkflowProcessor,
    AgentTurnWorkflowProcessor,
    ScheduledPublishWorkflowProcessor,
    PublishProviderGateService,
  ],
})
export class ProcessorsModule {}
