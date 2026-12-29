import { DailyCoachService } from '@api/analytics/daily-coach.service';
import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { AgentTransferRollupModule } from '@api/collections/agent-transfers/agent-transfer-rollup.module';
import { BrandRelocationJobsModule } from '@api/collections/brands/brand-relocation-jobs.module';
import { ContextEmbeddingCoreModule } from '@api/collections/contexts/context-embedding-core.module';
import { KnowledgeConflictCoreModule } from '@api/collections/contexts/knowledge-conflict-core.module';
import { CredentialsModule } from '@api/collections/credentials/credentials.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { WorkflowExecutionsModule } from '@api/collections/workflow-executions/workflow-executions.module';
import { WorkflowsModule } from '@api/collections/workflows/workflows.module';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { AccountAnalyticsSnapshotService } from '@api/endpoints/analytics/account-analytics-snapshot.service';
import { WebhooksCoreModule } from '@api/endpoints/webhooks/webhooks-core.module';
import { AdDialogueVerificationModule } from '@api/services/ad-dialogue-verification/ad-dialogue-verification.module';
import { AdminRecapModule } from '@api/services/admin-recap/admin-recap.module';
import { AgentThreadingCoreModule } from '@api/services/agent-threading/agent-threading-core.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { GenerationJudgeModule } from '@api/services/generation-judge/generation-judge.module';
import { CrunModule } from '@api/services/integrations/crun/crun.module';
import { GoogleSearchConsoleModule } from '@api/services/integrations/google-search-console/google-search-console.module';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { NotificationsModule } from '@api/services/notifications/notifications.module';
import { ReplyBotModule } from '@api/services/reply-bot/reply-bot.module';
import { StillBrandLayerModule } from '@api/services/still-brand-layer/still-brand-layer.module';
import { WorkspaceTaskRollupModule } from '@api/services/task-orchestration/workspace-task-rollup.module';
import { VideoCompletionCoreModule } from '@api/services/video-completion/video-completion-core.module';
import {
  PLATFORM_SCHEDULE_QUEUE,
  PUBLISH_SWEEP_QUEUE,
  WORKFLOW_EXECUTION_QUEUE,
} from '@genfeedai/contracts/queue';
import { ConfigModule as LibsConfigModule } from '@libs/config/config.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@workers/config/config.module';
import { CronUnfinishedTextRunsModule } from '@workers/crons/activities/cron.unfinished-text-runs.module';
import { CronAgentSignupCleanupModule } from '@workers/crons/agent-signup-cleanup/cron.agent-signup-cleanup.module';
import { CronAvatarTwinsModule } from '@workers/crons/avatar-twins/cron.avatar-twins.module';
import { CronBrandedDispatchRecoveryModule } from '@workers/crons/branded-dispatch-recovery/cron.branded-dispatch-recovery.module';
import { CronCredentialsModule } from '@workers/crons/credentials/cron.credentials.module';
import { CronCreditsModule } from '@workers/crons/credits/cron.credits.module';
import { CronEngagementModule } from '@workers/crons/engagement/cron.engagement.module';
import { CronExternalVoiceCatalogModule } from '@workers/crons/external-voice-catalog/cron.external-voice-catalog.module';
import { CronFalModelWatcherModule } from '@workers/crons/fal-model-watcher/cron.fal-model-watcher.module';
import { CronHiggsfieldModelWatcherModule } from '@workers/crons/higgsfield-model-watcher/cron.higgsfield-model-watcher.module';
import { CronIngredientsModule } from '@workers/crons/ingredients/cron.ingredients.module';
import { CronLifecycleEmailsModule } from '@workers/crons/lifecycle-emails/cron.lifecycle-emails.module';
import { CronListeningTopicsModule } from '@workers/crons/listening-topics/cron.listening-topics.module';
import { CronMediaDeliveryRecoveryModule } from '@workers/crons/media-delivery-recovery/cron.media-delivery-recovery.module';
import { CronMediaPerceptionModule } from '@workers/crons/media-perception/cron.media-perception.module';
import { CronModelDeprecationModule } from '@workers/crons/model-deprecation/cron.model-deprecation.module';
import { CronModelWatcherModule } from '@workers/crons/model-watcher/cron.model-watcher.module';
import { CronNewsletterSendsModule } from '@workers/crons/newsletter-sends/cron.newsletter-sends.module';
import { CronNotificationRetentionModule } from '@workers/crons/notification-retention/cron.notification-retention.module';
import { CronOAuthClientCleanupModule } from '@workers/crons/oauth-client-cleanup/cron.oauth-client-cleanup.module';
import { CronOutlierLibraryReadModule } from '@workers/crons/outlier-library/cron.outlier-library-read.module';
import { CronPatternExtractionModule } from '@workers/crons/pattern-extraction/cron.pattern-extraction.module';
import { CronPostsModule } from '@workers/crons/posts/cron.posts.module';
import { CronProviderCatalogWatchersModule } from '@workers/crons/provider-catalog-watcher/cron.provider-catalog-watchers.module';
import { CronReviewGateModule } from '@workers/crons/review-gate/cron.review-gate.module';
import { CronRssModule } from '@workers/crons/rss/cron.rss.module';
import { CronSocialSourceResyncModule } from '@workers/crons/social-sources/cron.social-source-resync.module';
import { CronStreaksModule } from '@workers/crons/streaks/cron.streaks.module';
import { CronTiktokModule } from '@workers/crons/tiktok/cron.tiktok.module';
import { CronTranscriptPurgeModule } from '@workers/crons/transcript-purge/cron.transcript-purge.module';
import { CronTrendsModule } from '@workers/crons/trends/cron.trends.module';
import { CronTurboRunModule } from '@workers/crons/turbo-run/cron.turbo-run.module';
import { CronVideoRetentionModule } from '@workers/crons/video-retention/cron.video-retention.module';
import { CronWorkflowArtifactsModule } from '@workers/crons/workflow-artifacts/cron.workflow-artifacts.module';
import { CronXRepliesModule } from '@workers/crons/x-replies/cron.x-replies.module';
import { CronYoutubeModule } from '@workers/crons/youtube/cron.youtube.module';
import { QueueMetricsModule } from '@workers/monitoring/queue-metrics.module';
import { NotificationDeliveryRecoveryModule } from '@workers/processors/api/queues/notification-delivery/notification-delivery-recovery.module';
import { ChannelHistoryService } from '@workers/scheduling/channel-history.service';
import { PendingWorkflowExecutionReconcileService } from '@workers/scheduling/pending-workflow-execution-reconcile.service';
import { PlatformAccountTaskHandlers } from '@workers/scheduling/platform-account-task-handlers.service';
import { PlatformMediaSchedulesService } from '@workers/scheduling/platform-media-schedules.service';
import { PlatformMediaTaskHandlers } from '@workers/scheduling/platform-media-task-handlers.service';
import { PlatformPublishingTaskHandlers } from '@workers/scheduling/platform-publishing-task-handlers.service';
import { PlatformRecoverySchedulesService } from '@workers/scheduling/platform-recovery-schedules.service';
import { PlatformScheduleRegistryService } from '@workers/scheduling/platform-schedule-registry.service';
import { PlatformSchedulesProcessor } from '@workers/scheduling/platform-schedules.processor';
import { PlatformSearchSchedulesService } from '@workers/scheduling/platform-search-schedules.service';
import { PlatformWorkflowSchedulesService } from '@workers/scheduling/platform-workflow-schedules.service';
import { ProviderModelFetchService } from '@workers/scheduling/provider-model-fetch.service';
import { PublishSweepsProcessor } from '@workers/scheduling/publish-sweeps.processor';
import { WorkflowContinuationReconcileService } from '@workers/scheduling/workflow-continuation-reconcile.service';
import { CrunReconcileService } from '@workers/services/crun-reconcile.service';
import { DailyBriefScheduleService } from './daily-brief-schedule.service';

@Module({
  imports: [
    ContextEmbeddingCoreModule,
    KnowledgeConflictCoreModule,
    BrandRelocationJobsModule,
    AgentThreadingCoreModule,
    ByokModule,
    CrunModule,
    ConfigModule,
    LibsConfigModule,
    LoggerModule,
    OrganizationModuleAccessModule,
    PlatformSettingsModule,
    WorkflowsModule,
    WorkflowExecutionsModule,
    IngredientsModule,
    VideoCompletionCoreModule,
    WebhooksCoreModule,
    BrandAccessModule,
    NotificationsModule,
    AdminRecapModule,
    WorkspaceTaskRollupModule,
    AgentTransferRollupModule,
    AdDialogueVerificationModule,
    GenerationJudgeModule,
    StillBrandLayerModule,
    BullModule.registerQueue(
      {
        defaultJobOptions: {
          attempts: 1,
          removeOnComplete: 20,
          removeOnFail: 50,
        },
        name: PLATFORM_SCHEDULE_QUEUE,
      },
      {
        defaultJobOptions: {
          attempts: 1,
          removeOnComplete: 20,
          removeOnFail: 50,
        },
        name: PUBLISH_SWEEP_QUEUE,
      },
      // The registry drains platform-sweep jobs queued here before #5162.
      { name: WORKFLOW_EXECUTION_QUEUE },
    ),
    CronTurboRunModule,
    CronAvatarTwinsModule,
    CronCredentialsModule,
    CredentialsModule,
    GoogleSearchConsoleModule,
    CronCreditsModule,
    CronEngagementModule,
    CronExternalVoiceCatalogModule,
    CronFalModelWatcherModule,
    CronHiggsfieldModelWatcherModule,
    CronProviderCatalogWatchersModule,
    CronIngredientsModule,
    CronUnfinishedTextRunsModule,
    CronLifecycleEmailsModule,
    CronMediaDeliveryRecoveryModule,
    CronMediaPerceptionModule,
    CronModelDeprecationModule,
    CronModelWatcherModule,
    CronBrandedDispatchRecoveryModule,
    CronNewsletterSendsModule,
    CronNotificationRetentionModule,
    CronAgentSignupCleanupModule,
    CronOAuthClientCleanupModule,
    CronOutlierLibraryReadModule,
    CronPatternExtractionModule,
    CronPostsModule,
    CronReviewGateModule,
    CronRssModule,
    CronListeningTopicsModule,
    CronSocialSourceResyncModule,
    CronStreaksModule,
    CronTiktokModule,
    CronTranscriptPurgeModule,
    CronTrendsModule,
    CronVideoRetentionModule,
    CronWorkflowArtifactsModule,
    ReplyBotModule,
    CronXRepliesModule,
    CronYoutubeModule,
    NotificationDeliveryRecoveryModule,
    QueueMetricsModule,
  ],
  providers: [
    PlatformRecoverySchedulesService,
    ReplicateService,
    CrunReconcileService,
    PlatformMediaSchedulesService,
    ChannelHistoryService,
    AccountAnalyticsSnapshotService,
    PlatformSearchSchedulesService,
    PlatformScheduleRegistryService,
    PlatformMediaTaskHandlers,
    PlatformPublishingTaskHandlers,
    DailyBriefScheduleService,
    DailyCoachService,
    PlatformAccountTaskHandlers,
    PlatformSchedulesProcessor,
    ProviderModelFetchService,
    PublishSweepsProcessor,
    PlatformWorkflowSchedulesService,
    PendingWorkflowExecutionReconcileService,
    WorkflowContinuationReconcileService,
  ],
})
export class PlatformSchedulesModule {}
