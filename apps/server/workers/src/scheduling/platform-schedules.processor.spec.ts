import { PlatformAccountTaskHandlers } from '@workers/scheduling/platform-account-task-handlers.service';
import { PlatformMediaSchedulesService } from '@workers/scheduling/platform-media-schedules.service';
import { PlatformMediaTaskHandlers } from '@workers/scheduling/platform-media-task-handlers.service';
import { PlatformPublishingTaskHandlers } from '@workers/scheduling/platform-publishing-task-handlers.service';
import { PlatformRecoverySchedulesService } from '@workers/scheduling/platform-recovery-schedules.service';
import {
  isPublishSweepTask,
  PLATFORM_SCHEDULE_CATALOG,
  PLATFORM_SCHEDULED_TASKS,
  type PlatformScheduledTaskName,
} from '@workers/scheduling/platform-schedules.constants';
import { PlatformSchedulesProcessor } from '@workers/scheduling/platform-schedules.processor';
import type { Job } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';

function handler() {
  return vi.fn().mockResolvedValue(undefined);
}

describe('PlatformSchedulesProcessor', () => {
  const brief = { sweep: handler() };
  const config = { isDevSchedulersEnabled: true };
  const contextEmbeddings = { sweep: handler() };
  const knowledgeConflicts = { sweep: handler() };
  const turboRun = {
    reconcileTurboProjects: handler(),
    reconcileSettlementShortfalls: handler(),
    resumeStrandedTurboRuns: handler(),
  };
  const history = { capture: handler() };
  const search = { syncOrganicSearch: handler() };
  const credentials = {
    refreshExpiringTokens: handler(),
  };
  const falModels = { refreshRegistryModels: handler() };
  const higgsfieldModels = { discoverModels: handler() };
  const catalogWatchers = {
    discoverBeatApiModels: handler(),
    discoverOpenRouterModels: handler(),
  };
  const ingredients = {
    checkStuckProcessingIngredients: handler(),
    refreshMissingMetadataDimensions: handler(),
  };
  const unfinishedTextRuns = { failUnfinishedRuns: handler() };
  const mediaPerception = { queueDuePerceptions: handler() };
  const modelDeprecation = { deprecateSupersededModels: handler() };
  const replicateModels = { discoverNewModels: handler() };
  const outlierLibraryRead = { readTrackedCreators: handler() };
  const newsletterSends = { processDueSends: handler() };
  const notificationRecovery = { recover: handler() };
  const brandRelocations = { recover: handler() };
  const mediaDeliveryRecovery = { recoverMedia: handler() };
  const brandedDispatchRecovery = { recoverExpiredDispatches: handler() };
  const notificationRetention = { purgeExpiredNotifications: handler() };
  const agentSignupCleanup = { deleteUnpaidWorkspaces: handler() };
  const oauthClientCleanup = { deleteAbandonedClients: handler() };
  const patterns = { computeDailyPatterns: handler() };
  const posts = { publishScheduledPosts: handler() };
  const postQualityCheck = { checkDuePosts: handler() };
  const manualPostReminders = { sendDueReminders: handler() };
  const editorRenderBacklog = { publishBacklog: handler() };
  const queueMetrics = { publishQueueMetrics: handler() };
  const credits = {
    checkProviderBalances: handler(),
    grantLifetimeDealCredits: handler(),
    renewCreatorSubscriptions: handler(),
    resetWeeklyUsage: handler(),
    settleReferralRewards: handler(),
  };
  const reviewGate = { resolveTimedOutReviewGates: handler() };
  const rss = { pollEnabledSources: handler() };
  const socialSourceResync = { resyncDueSources: handler() };
  const listeningTopics = { collectDueTopics: handler() };
  const adminRecap = { sendWeeklyRecap: handler() };
  const lifecycleEmails = { processLifecycleEmails: handler() };
  const threadComments = { publishDueThreadComments: handler() };
  const streaks = { processStreaks: handler() };
  const tiktok = { checkPendingTiktokPosts: handler() };
  const transcripts = { purgeExpiredTranscripts: handler() };
  const trends = { refreshGlobalTrends: handler() };
  const videoRetention = { expireUnpostedVideos: handler() };
  const video = {
    reconcileEditorRenders: handler(),
    reconcileRawCutClips: handler(),
  };
  const workflowArtifacts = {
    purgeExpiredExecutions: handler(),
    queueExpiredArtifactCleanup: handler(),
  };
  const xMentions = { reconcile: handler() };
  const xReplyWatch = { watchRecentPostReplies: handler() };
  const externalVoiceCatalog = { syncFromProviders: handler() };
  const avatarTwins = { trackWaitingTwins: handler() };
  const youtubeMessages = { syncYoutubeMessages: handler() };
  const youtubeStatus = { checkScheduledYoutubeVideos: handler() };
  const youtubeRetention = { runDaily: handler() };
  const workflowSchedules = {
    sweep: handler(),
    reconcileContinuations: handler(),
    reconcilePendingExecutions: handler(),
    recoverWorkspaceTaskRollups: handler(),
    recoverAgentTransfers: handler(),
    wakeWaitingAgentEvents: handler(),
    recoverDelayedRuns: handler(),
  };
  const crun = { reconcile: handler(), synchronizeContracts: handler() };
  const logger = { debug: vi.fn(), warn: vi.fn() };

  const cases: Array<[PlatformScheduledTaskName, ReturnType<typeof handler>]> =
    [
      [PLATFORM_SCHEDULED_TASKS.CHANNEL_HISTORY, history.capture],
      [PLATFORM_SCHEDULED_TASKS.ORGANIC_SEARCH_SYNC, search.syncOrganicSearch],
      [PLATFORM_SCHEDULED_TASKS.ANALYTICS_DAILY_BRIEF, brief.sweep],
      [PLATFORM_SCHEDULED_TASKS.ADMIN_WEEKLY_RECAP, adminRecap.sendWeeklyRecap],
      [
        PLATFORM_SCHEDULED_TASKS.CONTEXT_EMBEDDING_SWEEP,
        contextEmbeddings.sweep,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.KNOWLEDGE_CONFLICT_SWEEP,
        knowledgeConflicts.sweep,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.BRAND_RELOCATION_RECOVERY,
        brandRelocations.recover,
      ],
      [PLATFORM_SCHEDULED_TASKS.CRUN_TASK_RECONCILE, crun.reconcile],
      [PLATFORM_SCHEDULED_TASKS.CRUN_CONTRACT_SYNC, crun.synchronizeContracts],
      [
        PLATFORM_SCHEDULED_TASKS.PROACTIVE_AGENT_STRATEGIES,
        workflowSchedules.sweep,
      ],
      [PLATFORM_SCHEDULED_TASKS.ANALYTICS_COLLECT, workflowSchedules.sweep],
      [PLATFORM_SCHEDULED_TASKS.ANALYTICS_SYNC, workflowSchedules.sweep],
      [
        PLATFORM_SCHEDULED_TASKS.CONTENT_LEARNING_RECONCILE,
        workflowSchedules.sweep,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.CONTENT_LEARNING_RETENTION,
        workflowSchedules.sweep,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.CONTENT_LOOP_AUTOPILOT,
        workflowSchedules.sweep,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.TURBO_RUN_CREDIT_SETTLEMENT_RECONCILE,
        turboRun.reconcileSettlementShortfalls,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.TURBO_RUN_RECONCILE,
        turboRun.resumeStrandedTurboRuns,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.TURBO_PROJECT_RECONCILE,
        turboRun.reconcileTurboProjects,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.CREATOR_SUBSCRIPTION_RENEWAL,
        credits.renewCreatorSubscriptions,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.CREDENTIAL_TOKEN_REFRESH,
        credentials.refreshExpiringTokens,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.EDITOR_RENDER_RECONCILE,
        video.reconcileEditorRenders,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.FAL_MODEL_DISCOVERY,
        falModels.refreshRegistryModels,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.HIGGSFIELD_MODEL_DISCOVERY,
        higgsfieldModels.discoverModels,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.BEATAPI_MODEL_DISCOVERY,
        catalogWatchers.discoverBeatApiModels,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.OPENROUTER_MODEL_DISCOVERY,
        catalogWatchers.discoverOpenRouterModels,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.LIFETIME_DEAL_CREDIT_GRANT,
        credits.grantLifetimeDealCredits,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.PROVIDER_BALANCE_CHECK,
        credits.checkProviderBalances,
      ],
      [PLATFORM_SCHEDULED_TASKS.USAGE_WEEK_RESET, credits.resetWeeklyUsage],
      [
        PLATFORM_SCHEDULED_TASKS.GLOBAL_TRENDS_REFRESH,
        trends.refreshGlobalTrends,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.INGREDIENT_METADATA_REFRESH,
        ingredients.refreshMissingMetadataDimensions,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.INGREDIENT_PROCESSING_RECONCILE,
        ingredients.checkStuckProcessingIngredients,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.UNFINISHED_TEXT_RUN_RECONCILE,
        unfinishedTextRuns.failUnfinishedRuns,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.MEDIA_DELIVERY_RECOVERY,
        mediaDeliveryRecovery.recoverMedia,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.MEDIA_PERCEPTION_SWEEP,
        mediaPerception.queueDuePerceptions,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.MODEL_DEPRECATION,
        modelDeprecation.deprecateSupersededModels,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.NEWSLETTER_SENDS,
        newsletterSends.processDueSends,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.NOTIFICATION_DELIVERY_RECOVERY,
        notificationRecovery.recover,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.BRANDED_DISPATCH_RECOVERY,
        brandedDispatchRecovery.recoverExpiredDispatches,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.NOTIFICATION_RETENTION,
        notificationRetention.purgeExpiredNotifications,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.AGENT_SIGNUP_CLEANUP,
        agentSignupCleanup.deleteUnpaidWorkspaces,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.OAUTH_CLIENT_CLEANUP,
        oauthClientCleanup.deleteAbandonedClients,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.PATTERN_EXTRACTION,
        patterns.computeDailyPatterns,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.PENDING_WORKFLOW_EXECUTION_RECONCILE,
        workflowSchedules.reconcilePendingExecutions,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.POSTS_MANUAL_POST_REMINDERS,
        manualPostReminders.sendDueReminders,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.POSTS_QUALITY_CHECK,
        postQualityCheck.checkDuePosts,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.EDITOR_RENDER_BACKLOG_PUBLISH,
        editorRenderBacklog.publishBacklog,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.QUEUE_METRICS_PUBLISH,
        queueMetrics.publishQueueMetrics,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.RAW_CUT_CLIP_RECONCILE,
        video.reconcileRawCutClips,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.REFERRAL_REWARD_SETTLEMENT,
        credits.settleReferralRewards,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.REPLICATE_MODEL_DISCOVERY,
        replicateModels.discoverNewModels,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.OUTLIER_LIBRARY_READ,
        outlierLibraryRead.readTrackedCreators,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.REVIEW_GATE_TIMEOUT,
        reviewGate.resolveTimedOutReviewGates,
      ],
      [PLATFORM_SCHEDULED_TASKS.RSS_AUTOPOST, rss.pollEnabledSources],
      [
        PLATFORM_SCHEDULED_TASKS.SOCIAL_SOURCE_OWN_ACCOUNT_RESYNC,
        socialSourceResync.resyncDueSources,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.LISTENING_TOPIC_COLLECTION,
        listeningTopics.collectDueTopics,
      ],
      [PLATFORM_SCHEDULED_TASKS.STREAK_MAINTENANCE, streaks.processStreaks],
      [
        PLATFORM_SCHEDULED_TASKS.LIFECYCLE_EMAILS,
        lifecycleEmails.processLifecycleEmails,
      ],
      [PLATFORM_SCHEDULED_TASKS.TIKTOK_STATUS, tiktok.checkPendingTiktokPosts],
      [
        PLATFORM_SCHEDULED_TASKS.TRANSCRIPT_PURGE,
        transcripts.purgeExpiredTranscripts,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.VIDEO_RETENTION,
        videoRetention.expireUnpostedVideos,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.WORKFLOW_ARTIFACT_CLEANUP,
        workflowArtifacts.queueExpiredArtifactCleanup,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.WORKFLOW_EXECUTION_PURGE,
        workflowArtifacts.purgeExpiredExecutions,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.WORKFLOW_CONTINUATION_RECONCILE,
        workflowSchedules.reconcileContinuations,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.WORKSPACE_TASK_ROLLUP_RECOVERY,
        workflowSchedules.recoverWorkspaceTaskRollups,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.AGENT_TRANSFER_RECOVERY,
        workflowSchedules.recoverAgentTransfers,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.AGENT_EVENT_WAITS,
        workflowSchedules.wakeWaitingAgentEvents,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.WORKFLOW_DELAY_RECOVERY,
        workflowSchedules.recoverDelayedRuns,
      ],
      [PLATFORM_SCHEDULED_TASKS.X_MENTION_SUBSCRIPTION, xMentions.reconcile],
      [
        PLATFORM_SCHEDULED_TASKS.X_REPLY_WATCH,
        xReplyWatch.watchRecentPostReplies,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.AVATAR_TWIN_TRACKING,
        avatarTwins.trackWaitingTwins,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.EXTERNAL_VOICE_CATALOG_SYNC,
        externalVoiceCatalog.syncFromProviders,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.YOUTUBE_MESSAGES,
        youtubeMessages.syncYoutubeMessages,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.YOUTUBE_STATUS,
        youtubeStatus.checkScheduledYoutubeVideos,
      ],
      [
        PLATFORM_SCHEDULED_TASKS.YOUTUBE_DATA_RETENTION,
        youtubeRetention.runDaily,
      ],
    ];

  let processor: PlatformSchedulesProcessor;
  const retiredProviders = new Set<string>();
  const routingSettings = {
    providerRoutingSetting: {
      findUnique: async ({ where }: { where: { provider: string } }) =>
        retiredProviders.has(where.provider)
          ? { retiredAt: new Date('2026-12-09T00:00:00Z') }
          : null,
    },
  };
  const providerModelFetch = {
    fetchModel: async (data: Record<string, unknown>) => ({
      created: true,
      modelId: 'model-new',
      ...data,
    }),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    config.isDevSchedulersEnabled = true;
    processor = new PlatformSchedulesProcessor(
      config as never,
      logger as never,
      new PlatformRecoverySchedulesService(
        notificationRecovery as never,
        brandRelocations as never,
        contextEmbeddings as never,
        mediaDeliveryRecovery as never,
        knowledgeConflicts as never,
        newsletterSends as never,
      ),
      workflowSchedules as never,
      providerModelFetch as never,
      new PlatformMediaTaskHandlers(
        turboRun as never,
        falModels as never,
        higgsfieldModels as never,
        catalogWatchers as never,
        ingredients as never,
        mediaPerception as never,
        modelDeprecation as never,
        replicateModels as never,
        outlierLibraryRead as never,
        transcripts as never,
        videoRetention as never,
        workflowArtifacts as never,
        externalVoiceCatalog as never,
        new PlatformMediaSchedulesService(
          video as never,
          crun as never,
          avatarTwins as never,
          unfinishedTextRuns as never,
        ),
        routingSettings as never,
      ),
      new PlatformPublishingTaskHandlers(
        posts as never,
        manualPostReminders as never,
        threadComments as never,
        tiktok as never,
        youtubeMessages as never,
        youtubeStatus as never,
        youtubeRetention as never,
        xReplyWatch as never,
        rss as never,
        socialSourceResync as never,
        patterns as never,
        trends as never,
        reviewGate as never,
        brandedDispatchRecovery as never,
        postQualityCheck as never,
      ),
      new PlatformAccountTaskHandlers(
        agentSignupCleanup as never,
        brief as never,
        credits as never,
        credentials as never,
        lifecycleEmails as never,
        notificationRetention as never,
        oauthClientCleanup as never,
        queueMetrics as never,
        editorRenderBacklog as never,
        adminRecap as never,
        search as never,
        history as never,
        listeningTopics as never,
        xMentions as never,
        streaks as never,
      ),
    );
  });

  it('has one dispatcher case for every catalog entry', () => {
    expect(cases.map(([taskName]) => taskName).sort()).toEqual(
      Object.keys(PLATFORM_SCHEDULE_CATALOG)
        .filter((taskName) => !isPublishSweepTask(taskName))
        .sort(),
    );
  });

  it.each(cases)('dispatches %s exactly once', async (taskName, expected) => {
    await processor.process({ name: taskName } as Job);

    expect(expected).toHaveBeenCalledOnce();
  });

  it('passes the scheduled timestamp to the canonical sweep', async () => {
    await processor.process({
      name: 'analytics-sync',
      timestamp: 123456,
    } as Job);
    expect(workflowSchedules.sweep).toHaveBeenCalledWith(
      'analytics-sync',
      123456,
    );
  });

  it('passes the scheduled timestamp to the platform collection sweep', async () => {
    await processor.process({
      name: 'analytics-collect',
      timestamp: 654321,
    } as Job);
    expect(workflowSchedules.sweep).toHaveBeenCalledWith(
      'analytics-collect',
      654321,
    );
  });

  const mediaCases: Array<
    [PlatformScheduledTaskName, ReturnType<typeof handler>]
  > = [
    [PLATFORM_SCHEDULED_TASKS.CRUN_TASK_RECONCILE, crun.reconcile],
    [PLATFORM_SCHEDULED_TASKS.CRUN_CONTRACT_SYNC, crun.synchronizeContracts],
    [
      PLATFORM_SCHEDULED_TASKS.EDITOR_RENDER_RECONCILE,
      video.reconcileEditorRenders,
    ],
    [
      PLATFORM_SCHEDULED_TASKS.RAW_CUT_CLIP_RECONCILE,
      video.reconcileRawCutClips,
    ],
  ];

  it.each(mediaCases)(
    'preserves underlying %s reconciliation failure',
    async (taskName, owner) => {
      const failure = new Error('owned reconciliation failed');
      owner.mockRejectedValueOnce(failure);
      await expect(processor.process({ name: taskName } as Job)).rejects.toBe(
        failure,
      );
      expect(owner).toHaveBeenCalledOnce();
    },
  );

  it('awaits the actual media owner before settling the schedule job', async () => {
    let finish: (() => void) | undefined;
    crun.reconcile.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    let settled = false;
    const pending = processor
      .process({ name: PLATFORM_SCHEDULED_TASKS.CRUN_TASK_RECONCILE } as Job)
      .then(() => {
        settled = true;
      });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(finish).toBeDefined();
    finish?.();
    await pending;
    expect(settled).toBe(true);
  });

  it.each(mediaCases)(
    'keeps %s disabled without calling either media owner',
    async (taskName) => {
      config.isDevSchedulersEnabled = false;
      await processor.process({ name: taskName } as Job);
      for (const [, owner] of mediaCases) expect(owner).not.toHaveBeenCalled();
    },
  );

  it('skips a task name this worker version does not know without failing the job', async () => {
    await expect(
      processor.process({ name: 'unknown-task' } as Job),
    ).resolves.toBeUndefined();

    expect(posts.publishScheduledPosts).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('unknown-task'),
      expect.any(String),
    );
  });

  it.each([
    PLATFORM_SCHEDULED_TASKS.POSTS_PUBLISH,
    PLATFORM_SCHEDULED_TASKS.POSTS_THREAD_COMMENTS,
  ])(
    'leaves %s to the publish sweep queue when an old worker left it here',
    async (taskName) => {
      await expect(
        processor.process({ name: taskName } as Job),
      ).resolves.toBeUndefined();

      expect(posts.publishScheduledPosts).not.toHaveBeenCalled();
      expect(threadComments.publishDueThreadComments).not.toHaveBeenCalled();
    },
  );

  it('skips all dispatch when local schedulers are disabled', async () => {
    config.isDevSchedulersEnabled = false;

    await processor.process({
      name: PLATFORM_SCHEDULED_TASKS.POSTS_PUBLISH,
    } as Job);

    expect(posts.publishScheduledPosts).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalledOnce();
  });

  it('runs Fetch now with its job data even where local schedulers are off', async () => {
    config.isDevSchedulersEnabled = false;
    const data = {
      category: 'video',
      endpoint: 'acme/brand-new-video',
      provider: 'replicate',
    };

    await expect(
      processor.process({ data, name: 'provider-model-fetch' } as Job),
    ).resolves.toEqual({ created: true, modelId: 'model-new', ...data });
  });

  it('does not run the watcher of a retired provider', async () => {
    retiredProviders.add('replicate');
    try {
      await processor.process({
        name: PLATFORM_SCHEDULED_TASKS.REPLICATE_MODEL_DISCOVERY,
      } as Job);
      expect(replicateModels.discoverNewModels.mock.calls).toEqual([]);
    } finally {
      retiredProviders.clear();
    }
  });
});
