import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { EvaluationReadModule } from '@api/collections/evaluations/evaluation-read.module';
import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import {
  DraftFeedbackController,
  GuestFeedbackController,
} from '@api/collections/posts/controllers/operations/draft-feedback.controller';
import { DraftFeedbackService } from '@api/collections/posts/services/draft-feedback.service';
import { PostLinkTrackingService } from '@api/collections/posts/services/post-link-tracking.service';
import { TwitterModule } from '@api/services/integrations/twitter/twitter.module';
import { YoutubeModule } from '@api/services/integrations/youtube/youtube.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { TextTaskModelModule } from '@api/services/text-task-model/text-task-model.module';
/**
 * Posts Module
 * Published content tracking: schedule posts, track post status, manage recurring posts,
store platform post IDs/URLs, and multi-platform publishing.
 */

import { ActivitiesModule } from '@api/collections/activities/activities.module';
import { ApiKeysModule } from '@api/collections/api-keys/api-keys.module';
import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { ContentIntelligenceModule } from '@api/collections/content-intelligence/content-intelligence.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { MembersModule } from '@api/collections/members/members.module';
import { ModelsModule } from '@api/collections/models/models.module';
import { OrganizationSettingsModule } from '@api/collections/organization-settings/organization-settings.module';
import { PostGroupsModule } from '@api/collections/post-groups/post-groups.module';
import { AnalyticsCollectionModule } from '@api/collections/posts/analytics-collection.module';
import { PostsAnalyticsController } from '@api/collections/posts/controllers/analytics/posts-analytics.controller';
import { ContentMentionsController } from '@api/collections/posts/controllers/content-mentions.controller';
import { PostsAccountGenerationRetryController } from '@api/collections/posts/controllers/operations/posts-account-generation-retry.controller';
import { PostsGenerationController } from '@api/collections/posts/controllers/operations/posts-generation.controller';
import { PostsLinkPreviewController } from '@api/collections/posts/controllers/operations/posts-link-preview.controller';
import { PostsOperationsController } from '@api/collections/posts/controllers/operations/posts-operations.controller';
import { PostsLiveCheckController } from '@api/collections/posts/controllers/operations/posts-live-check.controller';
import { PostsPlatformEditController } from '@api/collections/posts/controllers/operations/posts-platform-edit.controller';
import { PostsRemovalController } from '@api/collections/posts/controllers/operations/posts-removal.controller';
import { PostsRetryController } from '@api/collections/posts/controllers/operations/posts-retry.controller';
import { PostsThreadDraftController } from '@api/collections/posts/controllers/operations/posts-thread-draft.controller';
import { PostsTranslationController } from '@api/collections/posts/controllers/operations/posts-translation.controller';
import { PostsController } from '@api/collections/posts/controllers/posts.controller';
import { PostVariationSourceGuard } from '@api/collections/posts/guards/post-variation-source.guard';
import { PostAccountFanoutModule } from '@api/collections/posts/post-account-fanout.module';
import { PostGenerationModule } from '@api/collections/posts/post-generation.module';
import { PostLifecycleModule } from '@api/collections/posts/post-lifecycle.module';
import { PostsCoreModule } from '@api/collections/posts/posts-core.module';
import { ChatMessageEditService } from '@api/collections/posts/services/chat-message-edit.service';
import { PostPlatformDeletionService } from '@api/collections/posts/services/post-platform-deletion.service';
import { PostPlatformEditService } from '@api/collections/posts/services/post-platform-edit.service';
import { PostRemovalService } from '@api/collections/posts/services/post-removal.service';
import { PostRepurposeService } from '@api/collections/posts/services/post-repurpose.service';
import { PostRetryService } from '@api/collections/posts/services/post-retry.service';
import { PostTranslationService } from '@api/collections/posts/services/post-translation.service';
import { PostVariationService } from '@api/collections/posts/services/post-variation.service';
import { ReviewablePostsService } from '@api/collections/posts/services/reviewable-posts.service';
import { PublishApprovalsModule } from '@api/collections/publish-approvals/publish-approvals.module';
import { TemplatesModule } from '@api/collections/templates/templates.module';
import { TrendsModule } from '@api/collections/trends/trends.module';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { TextTaskModelGuard } from '@api/helpers/guards/credits/text-task-model.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { QueuesModule } from '@api/queues/core/queues.module';
import { AgentContextAssemblyModule } from '@api/services/agent-context-assembly/agent-context-assembly.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { BeehiivModule } from '@api/services/integrations/beehiiv/beehiiv.module';
import { DevtoModule } from '@api/services/integrations/devto/devto.module';
import { DiscordModule } from '@api/services/integrations/discord/discord.module';
import { FacebookModule } from '@api/services/integrations/facebook/facebook.module';
import { GhostModule } from '@api/services/integrations/ghost/ghost.module';
import { GoogleBusinessModule } from '@api/services/integrations/google-business/google-business.module';
import { LinkedInModule } from '@api/services/integrations/linkedin/linkedin.module';
import { MastodonModule } from '@api/services/integrations/mastodon/mastodon.module';
import { OpenRouterModule } from '@api/services/integrations/openrouter/openrouter.module';
import { RedditModule } from '@api/services/integrations/reddit/reddit.module';
import { ReplicateModule } from '@api/services/integrations/replicate/replicate.module';
import { ShopifyModule } from '@api/services/integrations/shopify/shopify.module';
import { SlackModule } from '@api/services/integrations/slack/slack.module';
import { TelegramBotApiModule } from '@api/services/integrations/telegram/telegram-bot-api.module';
import { WordpressModule } from '@api/services/integrations/wordpress/wordpress.module';
import { NotificationsPublisherModule } from '@api/services/notifications/publisher/notifications-publisher.module';
import { PromptBuilderModule } from '@api/services/prompt-builder/prompt-builder.module';
import { QuotaModule } from '@api/services/quota/quota.module';
import { SeoModule } from '@api/services/seo/seo.module';
import { TurboRunModule } from '@api/services/turbo-run/turbo-run.module';
import { Module } from '@nestjs/common';

@Module({
  // PostsOperationsController must register before PostsController: its static
  // `PATCH /posts/batch` route has to be matched ahead of the inherited
  // `PATCH /posts/:id` on the BaseCRUD PostsController, which otherwise
  // captures `batch` as an :id and 404s the bulk endpoint.
  controllers: [
    DraftFeedbackController,
    GuestFeedbackController,
    ContentMentionsController,
    PostsAnalyticsController,
    PostsGenerationController,
    PostsAccountGenerationRetryController,
    PostsLinkPreviewController,
    PostsThreadDraftController,
    PostsTranslationController,
    PostsOperationsController,
    PostsLiveCheckController,
    PostsPlatformEditController,
    PostsRemovalController,
    PostsRetryController,
    PostsController,
  ],
  exports: [
    PostLinkTrackingService,
    AnalyticsCollectionModule,
    PostAccountFanoutModule,
    PostLifecycleModule,
    PostRepurposeService,
    PostTranslationService,
    PostsCoreModule,
    ReviewablePostsService,
  ],
  imports: [
    BeehiivModule,
    DevtoModule,
    DiscordModule,
    FacebookModule,
    GhostModule,
    GoogleBusinessModule,
    LinkedInModule,
    MastodonModule,
    RedditModule,
    ShopifyModule,
    SlackModule,
    TelegramBotApiModule,
    TwitterModule,
    WordpressModule,
    YoutubeModule,
    MediaUrlsModule,
    PlatformSettingsModule,
    EvaluationReadModule,
    PostGenerationModule,
    AnalyticsCollectionModule,
    TextTaskModelModule,
    AgentContextAssemblyModule,
    QueuesModule,
    ActivitiesModule,
    ApiKeysModule,
    PostsCoreModule,
    TurboRunModule,
    BrandAccessModule,
    BrandsCoreModule,
    ByokModule,
    ContentIntelligenceModule,
    CredentialsCoreModule,
    CreditsModule,
    IngredientsModule,
    MembersModule,
    ModelsModule,
    NotificationsPublisherModule,
    OpenRouterModule,
    OrganizationSettingsModule,
    PostAccountFanoutModule,
    PostGroupsModule,
    PostLifecycleModule,
    PromptBuilderModule,
    PublishApprovalsModule,
    QuotaModule,
    ReplicateModule,
    SeoModule,
    TemplatesModule,
    TrendsModule,
  ],
  providers: [
    DraftFeedbackService,
    PostLinkTrackingService,
    CreditsGuard,
    CreditsInterceptor,
    PostPlatformDeletionService,
    ChatMessageEditService,
    PostPlatformEditService,
    PostRemovalService,
    PostRetryService,
    PostRepurposeService,
    PostTranslationService,
    PostVariationService,
    PostVariationSourceGuard,
    TextTaskModelGuard,
    ReviewablePostsService,
  ],
})
export class PostsModule {}
