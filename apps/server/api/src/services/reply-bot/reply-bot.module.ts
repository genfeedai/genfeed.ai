import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { ProviderCreditAlertsModule } from '@api/services/integrations/_shared/provider-credit-alerts.module';
/**
 * Reply Bot Module
 *
 * Coordinates the multi-platform reply bot system including:
 * - Social content monitoring (mentions, comments, timelines)
 * - AI-powered reply generation
 * - Reply and DM execution
 * - Rate limiting
 * - Orchestration of the full workflow
 *
 * Supported platforms: Twitter/X, Instagram, TikTok, YouTube, Reddit
 *
 */

import { BotActivitiesModule } from '@api/collections/bot-activities/bot-activities.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { MonitoredAccountsModule } from '@api/collections/monitored-accounts/monitored-accounts.module';
import { ProcessedTweetsModule } from '@api/collections/processed-tweets/processed-tweets.module';
import { ReplyBotConfigsCoreModule } from '@api/collections/reply-bot-configs/reply-bot-configs-core.module';
import { TemplatesModule } from '@api/collections/templates/templates.module';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { ApifyModule } from '@api/services/integrations/apify/apify.module';
import { InstagramModule } from '@api/services/integrations/instagram/instagram.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { TwitterModule } from '@api/services/integrations/twitter/twitter.module';
import { PromptBuilderModule } from '@api/services/prompt-builder/prompt-builder.module';
import { AuthorReplyLoopService } from '@api/services/reply-bot/author-reply-loop.service';
import { BotActionExecutorService } from '@api/services/reply-bot/bot-action-executor.service';
import { InstagramCommentDmService } from '@api/services/reply-bot/instagram-comment-dm.service';
import { InstagramCommentDmQueueService } from '@api/services/reply-bot/instagram-comment-dm-queue.service';
import { RateLimitService } from '@api/services/reply-bot/rate-limit.service';
import { ReplyBotOrchestratorService } from '@api/services/reply-bot/reply-bot-orchestrator.service';
import { ReplyCandidatePrefilterService } from '@api/services/reply-bot/reply-candidate-prefilter.service';
import { ReplyGenerationService } from '@api/services/reply-bot/reply-generation.service';
import { ReplyInboundProcessorService } from '@api/services/reply-bot/reply-inbound-processor.service';
import { ReplyIntentClassifierService } from '@api/services/reply-bot/reply-intent-classifier.service';
import { ReplyPostWatchService } from '@api/services/reply-bot/reply-post-watch.service';
import { ReplyTargetDiscoveryService } from '@api/services/reply-bot/reply-target-discovery.service';
import { SocialMonitorService } from '@api/services/reply-bot/social-monitor.service';
import { XActivitySubscriptionService } from '@api/services/reply-bot/x-activity-subscription.service';
import { XActivityWebhookService } from '@api/services/reply-bot/x-activity-webhook.service';
import { XMentionAlertService } from '@api/services/reply-bot/x-mention-alert.service';
import { XMentionSubscriptionService } from '@api/services/reply-bot/x-mention-subscription.service';
import { XMentionUsageService } from '@api/services/reply-bot/x-mention-usage.service';
import { TypedDecisionsModule } from '@api/services/typed-decisions/typed-decisions.module';
import { INSTAGRAM_COMMENT_DM_QUEUE } from '@genfeedai/contracts/queue';
import { ConfigModule } from '@libs/config/config.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

@Module({
  exports: [
    // Export orchestrator for use by queues and controllers
    ReplyBotOrchestratorService,
    AuthorReplyLoopService,
    ReplyInboundProcessorService,
    ReplyPostWatchService,
    ReplyTargetDiscoveryService,
    XActivityWebhookService,
    XActivitySubscriptionService,
    XMentionSubscriptionService,

    BotActionExecutorService,
    InstagramCommentDmService,
    RateLimitService,
    ReplyCandidatePrefilterService,
    ReplyGenerationService,
    ReplyIntentClassifierService,
    // Export individual services for testing and direct access
    SocialMonitorService,
  ],
  imports: [
    ProviderCreditAlertsModule,
    OrganizationModuleAccessModule,
    PlatformSettingsModule,
    // Configuration
    ConfigModule,
    LoggerModule,

    ActivityRecordingModule,
    BotActivitiesModule,
    ByokModule,
    CreditsModule,
    CredentialsCoreModule,
    ModelsModule,
    MonitoredAccountsModule,
    ProcessedTweetsModule,
    // Collection modules
    ReplyBotConfigsCoreModule,

    PromptBuilderModule,
    ReplicateModule,
    // AI generation dependencies
    TemplatesModule,

    // Apify for multi-platform social media scraping (reading)
    ApifyModule,

    // Official X API for Following / timelines when bearer is configured
    TwitterModule,

    // Comments whose DM a cooldown or reply limit held back
    BullModule.registerQueue({ name: INSTAGRAM_COMMENT_DM_QUEUE }),

    // Instagram for comment replies and DMs
    InstagramModule,
    WorkflowsCoreModule,

    // Reply-bot intent as a typed decision (#4866).
    TypedDecisionsModule,
  ],
  providers: [
    AuthorReplyLoopService,
    BotActionExecutorService,
    InstagramCommentDmQueueService,
    InstagramCommentDmService,
    RateLimitService,
    ReplyCandidatePrefilterService,
    ReplyGenerationService,
    ReplyInboundProcessorService,
    ReplyIntentClassifierService,
    ReplyPostWatchService,
    ReplyTargetDiscoveryService,
    XActivityWebhookService,
    XActivitySubscriptionService,
    XMentionAlertService,
    XMentionSubscriptionService,
    XMentionUsageService,
    // Core services
    SocialMonitorService,

    // Orchestrator
    ReplyBotOrchestratorService,
  ],
})
export class ReplyBotModule {}
