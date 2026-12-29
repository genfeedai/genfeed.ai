import { AdminRecapService } from '@api/services/admin-recap/admin-recap.service';
import { XMentionSubscriptionService } from '@api/services/reply-bot/x-mention-subscription.service';
import { Injectable } from '@nestjs/common';
import { CronAgentSignupCleanupService } from '@workers/crons/agent-signup-cleanup/cron.agent-signup-cleanup.service';
import { CronCredentialsService } from '@workers/crons/credentials/cron.credentials.service';
import { CronCreditsService } from '@workers/crons/credits/cron.credits.service';
import { CronLifecycleEmailsService } from '@workers/crons/lifecycle-emails/cron.lifecycle-emails.service';
import { CronListeningTopicsService } from '@workers/crons/listening-topics/cron.listening-topics.service';
import { CronNotificationRetentionService } from '@workers/crons/notification-retention/cron.notification-retention.service';
import { CronOAuthClientCleanupService } from '@workers/crons/oauth-client-cleanup/cron.oauth-client-cleanup.service';
import { CronStreaksService } from '@workers/crons/streaks/cron.streaks.service';
import { EditorRenderBacklogService } from '@workers/monitoring/editor-render-backlog.service';
import { QueueMetricsService } from '@workers/monitoring/queue-metrics.service';
import { ChannelHistoryService } from '@workers/scheduling/channel-history.service';
import {
  PLATFORM_SCHEDULED_TASKS,
  type PlatformTaskHandler,
} from '@workers/scheduling/platform-schedules.constants';
import { PlatformSearchSchedulesService } from '@workers/scheduling/platform-search-schedules.service';
import { DailyBriefScheduleService } from './daily-brief-schedule.service';

/** Billing, credential, email, admin recap, social listening, X mention subscription, streak, notification-retention and queue-metrics tasks. */
@Injectable()
export class PlatformAccountTaskHandlers {
  constructor(
    private readonly agentSignupCleanup: CronAgentSignupCleanupService,
    private readonly brief: DailyBriefScheduleService,
    private readonly credits: CronCreditsService,
    private readonly credentials: CronCredentialsService,
    private readonly lifecycleEmails: CronLifecycleEmailsService,
    private readonly notificationRetention: CronNotificationRetentionService,
    private readonly oauthClientCleanup: CronOAuthClientCleanupService,
    private readonly queueMetrics: QueueMetricsService,
    private readonly editorRenderBacklog: EditorRenderBacklogService,
    private readonly adminRecap: AdminRecapService,
    private readonly search: PlatformSearchSchedulesService,
    private readonly history: ChannelHistoryService,
    private readonly listeningTopics: CronListeningTopicsService,
    private readonly xMentions: XMentionSubscriptionService,
    private readonly streaks: CronStreaksService,
  ) {}

  createHandlers() {
    return {
      [PLATFORM_SCHEDULED_TASKS.AGENT_SIGNUP_CLEANUP]: () =>
        this.agentSignupCleanup.deleteUnpaidWorkspaces(),
      [PLATFORM_SCHEDULED_TASKS.ANALYTICS_DAILY_BRIEF]: () =>
        this.brief.sweep(),
      [PLATFORM_SCHEDULED_TASKS.ADMIN_WEEKLY_RECAP]: () =>
        this.adminRecap.sendWeeklyRecap(),
      [PLATFORM_SCHEDULED_TASKS.LIFECYCLE_EMAILS]: () =>
        this.lifecycleEmails.processLifecycleEmails(),
      [PLATFORM_SCHEDULED_TASKS.CREATOR_SUBSCRIPTION_RENEWAL]: () =>
        this.credits.renewCreatorSubscriptions(),
      [PLATFORM_SCHEDULED_TASKS.CHANNEL_HISTORY]: () => this.history.capture(),
      [PLATFORM_SCHEDULED_TASKS.ORGANIC_SEARCH_SYNC]: () =>
        this.search.syncOrganicSearch(),
      [PLATFORM_SCHEDULED_TASKS.CREDENTIAL_TOKEN_REFRESH]: () =>
        this.credentials.refreshExpiringTokens(),
      [PLATFORM_SCHEDULED_TASKS.LIFETIME_DEAL_CREDIT_GRANT]: () =>
        this.credits.grantLifetimeDealCredits(),
      [PLATFORM_SCHEDULED_TASKS.PROVIDER_BALANCE_CHECK]: () =>
        this.credits.checkProviderBalances(),
      [PLATFORM_SCHEDULED_TASKS.USAGE_WEEK_RESET]: () =>
        this.credits.resetWeeklyUsage(),
      [PLATFORM_SCHEDULED_TASKS.LISTENING_TOPIC_COLLECTION]: () =>
        this.listeningTopics.collectDueTopics(),
      [PLATFORM_SCHEDULED_TASKS.NOTIFICATION_RETENTION]: () =>
        this.notificationRetention.purgeExpiredNotifications(),
      [PLATFORM_SCHEDULED_TASKS.OAUTH_CLIENT_CLEANUP]: () =>
        this.oauthClientCleanup.deleteAbandonedClients(),
      [PLATFORM_SCHEDULED_TASKS.EDITOR_RENDER_BACKLOG_PUBLISH]: () =>
        this.editorRenderBacklog.publishBacklog(),
      [PLATFORM_SCHEDULED_TASKS.QUEUE_METRICS_PUBLISH]: () =>
        this.queueMetrics.publishQueueMetrics(),
      [PLATFORM_SCHEDULED_TASKS.REFERRAL_REWARD_SETTLEMENT]: () =>
        this.credits.settleReferralRewards(),
      [PLATFORM_SCHEDULED_TASKS.STREAK_MAINTENANCE]: () =>
        this.streaks.processStreaks(),
      [PLATFORM_SCHEDULED_TASKS.X_MENTION_SUBSCRIPTION]: () =>
        this.xMentions.reconcile(),
    } satisfies Partial<
      Record<
        (typeof PLATFORM_SCHEDULED_TASKS)[keyof typeof PLATFORM_SCHEDULED_TASKS],
        PlatformTaskHandler
      >
    >;
  }
}
