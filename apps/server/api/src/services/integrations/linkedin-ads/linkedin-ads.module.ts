import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { LinkedInAdsController } from '@api/services/integrations/linkedin-ads/controllers/linkedin-ads.controller';
import { LinkedInAdsService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads.service';
import { LinkedInAdsOAuthService } from '@api/services/integrations/linkedin-ads/services/linkedin-ads-oauth.service';
import { createServiceModule } from '@api/shared/service-module.factory';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

const BaseModule = createServiceModule(LinkedInAdsService, {
  additionalImports: [
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    BrandsCoreModule,
    CredentialsCoreModule,
  ],
  additionalProviders: [LinkedInAdsOAuthService],
});

@Module({
  controllers: [LinkedInAdsController],
  exports: [LinkedInAdsService],
  imports: BaseModule.imports ?? [],
  providers: BaseModule.providers ?? [],
})
export class LinkedInAdsModule {}
