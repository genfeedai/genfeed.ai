import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { InstagramWebhookController } from '@api/collections/social-inbox/controllers/instagram-webhook.controller';
import { SocialInboxController } from '@api/collections/social-inbox/controllers/social-inbox.controller';
import { SocialInboxSyncController } from '@api/collections/social-inbox/controllers/social-inbox-sync.controller';
import { SocialReplyCampaignController } from '@api/collections/social-inbox/controllers/social-reply-campaign.controller';
import { SuggestedReplyCreditsGuard } from '@api/collections/social-inbox/guards/suggested-reply-credits.guard';
import { FacebookWebhookService } from '@api/collections/social-inbox/services/facebook-webhook.service';
import { InstagramWebhookService } from '@api/collections/social-inbox/services/instagram-webhook.service';
import { SocialInboxService } from '@api/collections/social-inbox/services/social-inbox.service';
import { SocialInboxActionService } from '@api/collections/social-inbox/services/social-inbox-action.service';
import { SocialInboxDmSenderService } from '@api/collections/social-inbox/services/social-inbox-dm-sender.service';
import { SocialInboxFacebookIngestionService } from '@api/collections/social-inbox/services/social-inbox-facebook-ingestion.service';
import { SocialInboxIngestionService } from '@api/collections/social-inbox/services/social-inbox-ingestion.service';
import { SocialInboxQueryService } from '@api/collections/social-inbox/services/social-inbox-query.service';
import { SocialInboxReadStateService } from '@api/collections/social-inbox/services/social-inbox-read-state.service';
import { SocialInboxRealtimeService } from '@api/collections/social-inbox/services/social-inbox-realtime.service';
import { SocialInboxReplySenderService } from '@api/collections/social-inbox/services/social-inbox-reply-sender.service';
import { SocialInboxSuggestedReplyService } from '@api/collections/social-inbox/services/social-inbox-suggested-reply.service';
import { SocialInboxSyncWorkflowService } from '@api/collections/social-inbox/services/social-inbox-sync-workflow.service';
import { SocialInboxThreadsIngestionService } from '@api/collections/social-inbox/services/social-inbox-threads-ingestion.service';
import { SocialInboxXNativeIngestionService } from '@api/collections/social-inbox/services/social-inbox-x-native-ingestion.service';
import { SocialReplyCampaignService } from '@api/collections/social-inbox/services/social-reply-campaign.service';
import { SocialReplyCampaignDispatchService } from '@api/collections/social-inbox/services/social-reply-campaign-dispatch.service';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { QueuesModule } from '@api/queues/core/queues.module';
import { FacebookModule } from '@api/services/integrations/facebook/facebook.module';
import { InstagramModule } from '@api/services/integrations/instagram/instagram.module';
import { LinkedInModule } from '@api/services/integrations/linkedin/linkedin.module';
import { ThreadsModule } from '@api/services/integrations/threads/threads.module';
import { TwitterModule } from '@api/services/integrations/twitter/twitter.module';
import { YoutubeModule } from '@api/services/integrations/youtube/youtube.module';
import { NotificationsModule } from '@api/services/notifications/notifications.module';
import { NotificationsPublisherModule } from '@api/services/notifications/publisher/notifications-publisher.module';
import { ReplyBotModule } from '@api/services/reply-bot/reply-bot.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    InstagramWebhookController,
    SocialInboxController,
    SocialInboxSyncController,
    SocialReplyCampaignController,
  ],
  exports: [
    FacebookWebhookService,
    SocialInboxService,
    SocialReplyCampaignDispatchService,
  ],
  imports: [
    PlatformSettingsModule,
    ReplyBotModule,
    FacebookModule,
    InstagramModule,
    LinkedInModule,
    ThreadsModule,
    NotificationsModule,
    NotificationsPublisherModule,
    QueuesModule,
    TwitterModule,
    WorkflowsCoreModule,
    YoutubeModule,
  ],
  providers: [
    FacebookWebhookService,
    InstagramWebhookService,
    SocialInboxSuggestedReplyService,
    SuggestedReplyCreditsGuard,
    SocialInboxActionService,
    SocialInboxDmSenderService,
    SocialInboxReplySenderService,
    SocialInboxFacebookIngestionService,
    SocialInboxIngestionService,
    SocialInboxQueryService,
    SocialInboxReadStateService,
    SocialInboxThreadsIngestionService,
    SocialInboxRealtimeService,
    SocialInboxService,
    SocialInboxSyncWorkflowService,
    SocialInboxXNativeIngestionService,
    SocialReplyCampaignDispatchService,
    SocialReplyCampaignService,
  ],
})
export class SocialInboxModule {}
