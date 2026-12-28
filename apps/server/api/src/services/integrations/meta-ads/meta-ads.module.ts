import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { SERVER_TOKENS } from '@api/server.dependencies';
import { MetaAdsController } from '@api/services/integrations/meta-ads/controllers/meta-ads.controller';
import { MetaAdsService } from '@api/services/integrations/meta-ads/services/meta-ads.service';
import { MetaLibraryDraftService } from '@api/services/integrations/meta-ads/services/meta-library-draft.service';
import { LoggerModule } from '@libs/logger/logger.module';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

@Module({
  controllers: [MetaAdsController],
  exports: [MetaAdsService, MetaLibraryDraftService],
  imports: [
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    LoggerModule,
    CredentialsCoreModule,
  ],
  providers: [
    MetaLibraryDraftService,
    MetaAdsService,
    { provide: SERVER_TOKENS.logger, useExisting: LoggerService },
  ],
})
export class MetaAdsModule {}
