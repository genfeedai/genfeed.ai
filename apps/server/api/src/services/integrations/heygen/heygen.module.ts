import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { ApiKeyHelperModule } from '@api/services/api-key/api-key-helper.module';
import { ByokModule } from '@api/services/byok/byok.module';
import { ProviderCreditAlertsModule } from '@api/services/integrations/_shared/provider-credit-alerts.module';
import { HeyGenController } from '@api/services/integrations/heygen/controllers/heygen.controller';
import { HEYGEN_IDENTITY_SERVICE } from '@api/services/integrations/heygen/heygen.tokens';
import { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { HeyGenIdentityService } from '@api/services/integrations/heygen/services/heygen-identity.service';
import { HeyGenSpeechVoicesService } from '@api/services/integrations/heygen/services/heygen-speech-voices.service';
import { HeyGenTwinService } from '@api/services/integrations/heygen/services/heygen-twin.service';
import { HeyGenVideoToolsService } from '@api/services/integrations/heygen/services/heygen-video-tools.service';
import { HeyGenVoiceCatalogService } from '@api/services/integrations/heygen/services/heygen-voice-catalog.service';
import { createServiceModule } from '@api/shared/service-module.factory';
import { PollUntilModule } from '@api/shared/services/poll-until/poll-until.module';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

const BaseModule = createServiceModule(HeyGenService, {
  additionalImports: [
    ProviderCreditAlertsModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    ApiKeyHelperModule,
    PollUntilModule,
    ByokModule,
  ],
});

@Module({
  controllers: [HeyGenController],
  exports: [
    ...(BaseModule.exports ?? []),
    HeyGenIdentityService,
    HEYGEN_IDENTITY_SERVICE,
    HeyGenSpeechVoicesService,
    HeyGenTwinService,
    HeyGenVideoToolsService,
  ],
  imports: BaseModule.imports,
  providers: [
    ...(BaseModule.providers ?? []),
    HeyGenIdentityService,
    { provide: HEYGEN_IDENTITY_SERVICE, useExisting: HeyGenIdentityService },
    HeyGenSpeechVoicesService,
    HeyGenTwinService,
    HeyGenVideoToolsService,
    HeyGenVoiceCatalogService,
  ],
})
export class HeyGenModule {}
