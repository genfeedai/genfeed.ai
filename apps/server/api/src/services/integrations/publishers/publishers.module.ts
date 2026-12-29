import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { PostsModule } from '@api/collections/posts/posts.module';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { SERVER_TOKENS } from '@api/index';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import { ProviderCreditAlertsModule } from '@api/services/integrations/_shared/provider-credit-alerts.module';
import { BeehiivModule } from '@api/services/integrations/beehiiv/beehiiv.module';
import { BlueskyModule } from '@api/services/integrations/bluesky/bluesky.module';
import { DevtoModule } from '@api/services/integrations/devto/devto.module';
import { DiscordModule } from '@api/services/integrations/discord/discord.module';
import { FacebookModule } from '@api/services/integrations/facebook/facebook.module';
import { FanvueModule } from '@api/services/integrations/fanvue/fanvue.module';
import { GhostModule } from '@api/services/integrations/ghost/ghost.module';
import { GoogleBusinessModule } from '@api/services/integrations/google-business/google-business.module';
import { InstagramModule } from '@api/services/integrations/instagram/instagram.module';
import { LinkedInModule } from '@api/services/integrations/linkedin/linkedin.module';
import { MastodonModule } from '@api/services/integrations/mastodon/mastodon.module';
import { MediumModule } from '@api/services/integrations/medium/medium.module';
import { PinterestModule } from '@api/services/integrations/pinterest/pinterest.module';
import { BeehiivPublisherService } from '@api/services/integrations/publishers/beehiiv-publisher.service';
import { BlueskyPublisherService } from '@api/services/integrations/publishers/bluesky-publisher.service';
import { DevtoPublisherService } from '@api/services/integrations/publishers/devto-publisher.service';
import { DiscordPublisherService } from '@api/services/integrations/publishers/discord-publisher.service';
import { FacebookPublisherService } from '@api/services/integrations/publishers/facebook-publisher.service';
import { FanvuePublisherService } from '@api/services/integrations/publishers/fanvue-publisher.service';
import { GenfeedPublisherService } from '@api/services/integrations/publishers/genfeed-publisher.service';
import { GhostPublisherService } from '@api/services/integrations/publishers/ghost-publisher.service';
import { GoogleBusinessPublisherService } from '@api/services/integrations/publishers/google-business-publisher.service';
import { InstagramPublisherService } from '@api/services/integrations/publishers/instagram-publisher.service';
import { LinkedInPublisherService } from '@api/services/integrations/publishers/linkedin-publisher.service';
import { MastodonPublisherService } from '@api/services/integrations/publishers/mastodon-publisher.service';
import { MediumPublisherService } from '@api/services/integrations/publishers/medium-publisher.service';
import { PinterestPublisherService } from '@api/services/integrations/publishers/pinterest-publisher.service';
import { PublisherFactoryService } from '@api/services/integrations/publishers/publisher-factory.service';
import { RedditPublisherService } from '@api/services/integrations/publishers/reddit-publisher.service';
import { ShopifyPublisherService } from '@api/services/integrations/publishers/shopify-publisher.service';
import { SlackPublisherService } from '@api/services/integrations/publishers/slack-publisher.service';
import { SnapchatPublisherService } from '@api/services/integrations/publishers/snapchat-publisher.service';
import { TelegramPublisherService } from '@api/services/integrations/publishers/telegram-publisher.service';
import { ThreadsPublisherService } from '@api/services/integrations/publishers/threads-publisher.service';
import { TikTokPublisherService } from '@api/services/integrations/publishers/tiktok-publisher.service';
import { TwitterPublisherService } from '@api/services/integrations/publishers/twitter-publisher.service';
import { WhatsappPublisherService } from '@api/services/integrations/publishers/whatsapp-publisher.service';
import { WordpressPublisherService } from '@api/services/integrations/publishers/wordpress-publisher.service';
import { YouTubePublisherService } from '@api/services/integrations/publishers/youtube-publisher.service';
import { RedditModule } from '@api/services/integrations/reddit/reddit.module';
import { ShopifyModule } from '@api/services/integrations/shopify/shopify.module';
import { SlackModule } from '@api/services/integrations/slack/slack.module';
import { SnapchatModule } from '@api/services/integrations/snapchat/snapchat.module';
import { TelegramBotApiModule } from '@api/services/integrations/telegram/telegram-bot-api.module';
import { ThreadsModule } from '@api/services/integrations/threads/threads.module';
import { TiktokModule } from '@api/services/integrations/tiktok/tiktok.module';
import { TwitterModule } from '@api/services/integrations/twitter/twitter.module';
import { WhatsappModule } from '@api/services/integrations/whatsapp/whatsapp.module';
import { WordpressModule } from '@api/services/integrations/wordpress/wordpress.module';
import { YoutubeModule } from '@api/services/integrations/youtube/youtube.module';
import { MediaUrlsModule } from '@api/services/media-urls/media-urls.module';
import { ConfigModule } from '@libs/config/config.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

const SERVER_PUBLISHER_FACTORY_PROVIDER = {
  provide: SERVER_TOKENS.publisherFactory,
  useExisting: PublisherFactoryService,
};

@Module({
  exports: [
    BeehiivPublisherService,
    BlueskyPublisherService,
    DevtoPublisherService,
    DiscordPublisherService,
    FacebookPublisherService,
    FanvuePublisherService,
    GenfeedPublisherService,
    GhostPublisherService,
    GoogleBusinessPublisherService,
    InstagramPublisherService,
    LinkedInPublisherService,
    MastodonPublisherService,
    MediumPublisherService,
    PinterestPublisherService,
    // Export factory for use in cron service
    PublisherFactoryService,
    SERVER_PUBLISHER_FACTORY_PROVIDER,
    RedditPublisherService,
    ShopifyPublisherService,
    SlackPublisherService,
    SnapchatPublisherService,
    TelegramPublisherService,
    ThreadsPublisherService,
    TikTokPublisherService,
    // Export individual publishers if needed directly
    TwitterPublisherService,
    WhatsappPublisherService,
    WordpressPublisherService,
    YouTubePublisherService,
  ],
  imports: [
    ProviderCreditAlertsModule,
    ConfigModule,
    MediaUrlsModule,
    FilesClientModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    LoggerModule,

    // Platform integration modules
    BeehiivModule,
    BlueskyModule,
    DevtoModule,
    DiscordModule,
    FacebookModule,
    FanvueModule,
    GhostModule,
    GoogleBusinessModule,
    InstagramModule,
    LinkedInModule,
    MastodonModule,
    MediumModule,
    PinterestModule,
    RedditModule,
    ShopifyModule,
    SlackModule,
    SnapchatModule,
    TelegramBotApiModule,
    ThreadsModule,
    TiktokModule,
    TwitterModule,
    WhatsappModule,
    WordpressModule,
    YoutubeModule,

    // Data modules
    CredentialsCoreModule,
    PostsModule,
  ],
  providers: [
    BeehiivPublisherService,
    BlueskyPublisherService,
    DevtoPublisherService,
    DiscordPublisherService,
    FacebookPublisherService,
    FanvuePublisherService,
    GenfeedPublisherService,
    GhostPublisherService,
    GoogleBusinessPublisherService,
    InstagramPublisherService,
    LinkedInPublisherService,
    MastodonPublisherService,
    MediumPublisherService,
    PinterestPublisherService,
    // Factory
    PublisherFactoryService,
    SERVER_PUBLISHER_FACTORY_PROVIDER,
    RedditPublisherService,
    ShopifyPublisherService,
    SlackPublisherService,
    SnapchatPublisherService,
    TelegramPublisherService,
    ThreadsPublisherService,
    TikTokPublisherService,
    // Publisher services
    TwitterPublisherService,
    WhatsappPublisherService,
    WordpressPublisherService,
    YouTubePublisherService,
  ],
})
export class PublishersModule {}
