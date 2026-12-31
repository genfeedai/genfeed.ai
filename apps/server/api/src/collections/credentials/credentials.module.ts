/**
 * Credentials Module (Full)
 * Includes legacy provider-specific routes plus provider-neutral publishing routes.
 * Most callers should import CredentialsCoreModule instead.
 */
import { BrandsModule } from '@api/collections/brands/brands.module';
import { CredentialSettingsController } from '@api/collections/credentials/controllers/credential-settings.controller';
import { CredentialsController } from '@api/collections/credentials/controllers/credentials.controller';
import { CredentialsPublishingController } from '@api/collections/credentials/controllers/credentials-publishing.controller';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { CredentialPublishingOperationsService } from '@api/collections/credentials/services/credential-publishing-operations.service';
import { CredentialRefresherRegistry } from '@api/collections/credentials/services/credential-refresher.registry';
import { YoutubeDataRetentionModule } from '@api/collections/credentials/youtube-data-retention.module';
import { OrganizationsModule } from '@api/collections/organizations/organizations.module';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ChannelVideoModule } from '@api/services/channel-video/channel-video.module';
import { FacebookModule } from '@api/services/integrations/facebook/facebook.module';
import { FanvueModule } from '@api/services/integrations/fanvue/fanvue.module';
import { GoogleAdsModule } from '@api/services/integrations/google-ads/google-ads.module';
import { GoogleBusinessModule } from '@api/services/integrations/google-business/google-business.module';
import { GoogleSearchConsoleModule } from '@api/services/integrations/google-search-console/google-search-console.module';
import { InstagramModule } from '@api/services/integrations/instagram/instagram.module';
import { LinkedInModule } from '@api/services/integrations/linkedin/linkedin.module';
import { PinterestModule } from '@api/services/integrations/pinterest/pinterest.module';
import { RedditModule } from '@api/services/integrations/reddit/reddit.module';
import { SnapchatModule } from '@api/services/integrations/snapchat/snapchat.module';
import { ThreadsModule } from '@api/services/integrations/threads/threads.module';
import { TiktokModule } from '@api/services/integrations/tiktok/tiktok.module';
import { TwitterModule } from '@api/services/integrations/twitter/twitter.module';
import { YoutubeModule } from '@api/services/integrations/youtube/youtube.module';
import { QuotaModule } from '@api/services/quota/quota.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    CredentialsPublishingController,
    CredentialSettingsController,
    CredentialsController,
  ],
  exports: [CredentialsCoreModule],
  imports: [
    BrandsModule,
    ChannelVideoModule,
    CredentialsCoreModule,
    FacebookModule,
    FanvueModule,
    GoogleAdsModule,
    GoogleBusinessModule,
    GoogleSearchConsoleModule,
    InstagramModule,
    LinkedInModule,
    OrganizationsModule,
    PinterestModule,
    QuotaModule,
    RedditModule,
    SnapchatModule,
    ThreadsModule,
    TiktokModule,
    TwitterModule,
    YoutubeDataRetentionModule,
    YoutubeModule,
  ],
  providers: [
    CredentialPublishingOperationsService,
    CredentialRefresherRegistry,
    RolesGuard,
  ],
})
export class CredentialsModule {}
