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
import { OrganizationsModule } from '@api/collections/organizations/organizations.module';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ChannelVideoModule } from '@api/services/channel-video/channel-video.module';
import { FacebookModule } from '@api/services/integrations/facebook/facebook.module';
import { GoogleAdsModule } from '@api/services/integrations/google-ads/google-ads.module';
import { GoogleSearchConsoleModule } from '@api/services/integrations/google-search-console/google-search-console.module';
import { InstagramModule } from '@api/services/integrations/instagram/instagram.module';
import { LinkedInModule } from '@api/services/integrations/linkedin/linkedin.module';
import { PinterestModule } from '@api/services/integrations/pinterest/pinterest.module';
import { RedditModule } from '@api/services/integrations/reddit/reddit.module';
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
    GoogleAdsModule,
    GoogleSearchConsoleModule,
    InstagramModule,
    LinkedInModule,
    OrganizationsModule,
    PinterestModule,
    QuotaModule,
    RedditModule,
    TiktokModule,
    TwitterModule,
    YoutubeModule,
  ],
  providers: [CredentialPublishingOperationsService, RolesGuard],
})
export class CredentialsModule {}
