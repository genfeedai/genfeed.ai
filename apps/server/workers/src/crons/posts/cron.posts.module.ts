import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ActivitiesModule } from '@api/collections/activities/activities.module';
import { CredentialsModule } from '@api/collections/credentials/credentials.module';
import { TikTokBookingAudienceService } from '@api/collections/credentials/services/tiktok-booking-audience.service';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { OrganizationsModule } from '@api/collections/organizations/organizations.module';
import { XQuoteEntitlementService } from '@api/collections/post-follow-ups/services/x-quote-entitlement.service';
import { PostsModule } from '@api/collections/posts/posts.module';
import { ScheduledPostWorkflowQueueService } from '@api/collections/posts/services/scheduled-post-workflow-queue.service';
import { WorkflowsModule } from '@api/collections/workflows/workflows.module';
import { OrganizationPaidAccessModule } from '@api/common/subscriptions/organization-paid-access.module';
import { XPostingBillingGate } from '@api/common/subscriptions/x-posting-billing-gate.service';
import {
  AgentArtifactReferenceService,
  AgentScopeContextService,
  PostLifecycleService,
  PublishApprovalsService,
  SERVER_TOKENS,
} from '@api/index';
import { BrandPublishPolicyModule } from '@api/services/brand-publish-policy/brand-publish-policy.module';
import { BrandPublishPolicyService } from '@api/services/brand-publish-policy/brand-publish-policy.service';
import { BrandedPublishHoldService } from '@api/services/branded-text-generation/branded-publish-hold.service';
import { ChannelVideoModule } from '@api/services/channel-video/channel-video.module';
import { ChannelVideoService } from '@api/services/channel-video/channel-video.service';
import { EmailMediaModule } from '@api/services/email-media/email-media.module';
import { PublishersModule } from '@api/services/integrations/publishers/publishers.module';
import { MediaAssessmentModule } from '@api/services/media-assessment/media-assessment.module';
import { MediaAssessmentService } from '@api/services/media-assessment/media-assessment.service';
import { MediaReadinessModule } from '@api/services/media-readiness/media-readiness.module';
import { PostCheckModule } from '@api/services/post-check/post-check.module';
import { QuotaModule } from '@api/services/quota/quota.module';
import { ReplyBotModule } from '@api/services/reply-bot/reply-bot.module';
import { WebhookClientModule } from '@api/services/webhook-client/webhook-client.module';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaModule } from '@libs/prisma/prisma.module';
import { PrismaService } from '@libs/prisma/prisma.service';
import { forwardRef, Module } from '@nestjs/common';
import { CronCredentialsModule } from '@workers/crons/credentials/cron.credentials.module';
import { CronManualPostRemindersService } from '@workers/crons/posts/cron.manual-post-reminders.service';
import { CronPostQualityCheckService } from '@workers/crons/posts/cron.post-quality-check.service';
import { CronPostsService } from '@workers/crons/posts/cron.posts.service';
import { WorkersQueuesModule } from '@workers/queues/queues.module';
import { PostFollowUpDeliveryService } from '@workers/services/post-follow-up-delivery.service';
import { PostRepeatSchedulerService } from '@workers/services/post-repeat-scheduler.service';
import { ReleaseRecurrenceMaterializerService } from '@workers/services/release-recurrence-materializer.service';
import { ScheduledPostChannelRecoveryService } from '@workers/services/scheduled-post-channel-recovery.service';
import { ScheduledPostDeliveryService } from '@workers/services/scheduled-post-delivery.service';
import { ScheduledPostDiscoveryService } from '@workers/services/scheduled-post-discovery.service';
import { ScheduledPostExecutionGuardService } from '@workers/services/scheduled-post-execution-guard.service';
import { ScheduledPostFailureService } from '@workers/services/scheduled-post-failure.service';
import { ScheduledPostPublishFollowUps } from '@workers/services/scheduled-post-publish-follow-ups';
import { ScheduledPostSweepLockService } from '@workers/services/scheduled-post-sweep-lock.service';
import { ScheduledPostWorkflowService } from '@workers/services/scheduled-post-workflow.service';
import { ScheduledPostXBilling } from '@workers/services/scheduled-post-x-billing';
import { SchedulerPublishStateService } from '@workers/services/scheduler-publish-state.service';
import { ThreadCommentDeliveryService } from '@workers/services/thread-comment-delivery.service';

@Module({
  imports: [
    BrandAccessModule,
    BrandPublishPolicyModule,
    ChannelVideoModule,
    forwardRef(() => ActivitiesModule),
    forwardRef(() => CredentialsModule),
    forwardRef(() => CreditsModule),
    CronCredentialsModule,
    EmailMediaModule,
    forwardRef(() => OrganizationsModule),
    forwardRef(() => PostsModule),
    forwardRef(() => WebhookClientModule),
    MediaAssessmentModule,
    MediaReadinessModule,
    OrganizationPaidAccessModule,
    PostCheckModule,
    PublishersModule,
    QuotaModule,
    forwardRef(() => ReplyBotModule),
    PrismaModule,
    forwardRef(() => WorkersQueuesModule),
    forwardRef(() => WorkflowsModule),
  ],
  exports: [
    CronManualPostRemindersService,
    CronPostQualityCheckService,
    CronPostsService,
    PostFollowUpDeliveryService,
    ScheduledPostWorkflowService,
    ThreadCommentDeliveryService,
  ],
  providers: [
    AgentArtifactReferenceService,
    CronManualPostRemindersService,
    CronPostQualityCheckService,
    CronPostsService,
    PostFollowUpDeliveryService,
    PostRepeatSchedulerService,
    ScheduledPostChannelRecoveryService,
    ScheduledPostDeliveryService,
    ScheduledPostDiscoveryService,
    ScheduledPostExecutionGuardService,
    ScheduledPostFailureService,
    ScheduledPostPublishFollowUps,
    ScheduledPostSweepLockService,
    ScheduledPostWorkflowQueueService,
    ScheduledPostWorkflowService,
    ScheduledPostXBilling,
    ThreadCommentDeliveryService,
    XPostingBillingGate,
    XQuoteEntitlementService,
    { provide: SERVER_TOKENS.logger, useExisting: LoggerService },
    { provide: SERVER_TOKENS.prisma, useExisting: PrismaService },
    {
      inject: [PrismaService, LoggerService, PostLifecycleService],
      provide: SchedulerPublishStateService,
      useFactory: (
        prisma: PrismaService,
        logger: LoggerService,
        postLifecycleService: PostLifecycleService,
      ) =>
        new SchedulerPublishStateService(prisma, logger, postLifecycleService),
    },
    {
      inject: [
        PrismaService,
        LoggerService,
        PublishApprovalsService,
        TikTokBookingAudienceService,
      ],
      provide: ReleaseRecurrenceMaterializerService,
      useFactory: (
        prisma: PrismaService,
        logger: LoggerService,
        approvals: PublishApprovalsService,
        tiktokAudience: TikTokBookingAudienceService,
      ) =>
        new ReleaseRecurrenceMaterializerService(
          prisma,
          logger,
          approvals,
          tiktokAudience,
        ),
    },
    {
      inject: [PrismaService, LoggerService, BrandAccessService],
      provide: AgentScopeContextService,
      useFactory: (
        prisma: PrismaService,
        logger: LoggerService,
        access: BrandAccessService,
      ) => new AgentScopeContextService(prisma, logger, access),
    },
    {
      // The media assessment gate (readiness plus the enhancement-failure
      // check) belongs on every publish-capable construction, not just the API
      // module's: this provider backs the scheduled publishing workflows, which
      // create and claim unattended approvals of their own. Readiness alone has
      // no `assessPublishMedia`, so the enhancement gate would silently pass.
      inject: [
        PrismaService,
        AgentArtifactReferenceService,
        LoggerService,
        MediaAssessmentService,
        BrandPublishPolicyService,
        ChannelVideoService,
      ],
      provide: PublishApprovalsService,
      useFactory: (
        prisma: PrismaService,
        artifactReferenceService: AgentArtifactReferenceService,
        logger: LoggerService,
        mediaGate: MediaAssessmentService,
        brandPublishPolicy: BrandPublishPolicyService,
        channelVideoService: ChannelVideoService,
      ) =>
        new PublishApprovalsService(
          prisma,
          artifactReferenceService,
          logger,
          mediaGate,
          new BrandedPublishHoldService(prisma, brandPublishPolicy),
          channelVideoService,
        ),
    },
  ],
})
export class CronPostsModule {}
