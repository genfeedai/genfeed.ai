import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { GoogleSearchConsoleController } from '@api/services/integrations/google-search-console/controllers/google-search-console.controller';
import { GoogleSearchConsoleService } from '@api/services/integrations/google-search-console/services/google-search-console.service';
import { GoogleSearchConsoleOAuthService } from '@api/services/integrations/google-search-console/services/google-search-console-oauth.service';
import { createServiceModule } from '@api/shared/service-module.factory';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { OrganicSearchService } from './services/organic-search.service';

const BaseModule = createServiceModule(GoogleSearchConsoleService, {
  additionalImports: [
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    BrandsCoreModule,
    CredentialsCoreModule,
  ],
  additionalProviders: [GoogleSearchConsoleOAuthService, OrganicSearchService],
});

@Module({
  controllers: [GoogleSearchConsoleController],
  exports: [
    OrganicSearchService,
    GoogleSearchConsoleService,
    GoogleSearchConsoleOAuthService,
  ],
  imports: BaseModule.imports ?? [],
  providers: BaseModule.providers ?? [],
})
export class GoogleSearchConsoleModule {}
