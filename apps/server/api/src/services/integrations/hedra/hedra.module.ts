import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { ApiKeyHelperModule } from '@api/services/api-key/api-key-helper.module';
import { ProviderCreditAlertsModule } from '@api/services/integrations/_shared/provider-credit-alerts.module';
import { HedraController } from '@api/services/integrations/hedra/controllers/hedra.controller';
import { HedraService } from '@api/services/integrations/hedra/services/hedra.service';
import { createServiceModule } from '@api/shared/service-module.factory';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

const BaseModule = createServiceModule(HedraService, {
  additionalImports: [
    ProviderCreditAlertsModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
    ApiKeyHelperModule,
  ],
});

@Module({
  controllers: [HedraController],
  exports: BaseModule.exports,
  imports: BaseModule.imports,
  providers: BaseModule.providers,
})
export class HedraModule {}
