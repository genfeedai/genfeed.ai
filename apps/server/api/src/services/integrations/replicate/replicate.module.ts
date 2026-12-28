import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { ProviderCreditAlertsModule } from '@api/services/integrations/_shared/provider-credit-alerts.module';
import { OpenRouterModule } from '@api/services/integrations/openrouter/openrouter.module';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { createServiceModule } from '@api/shared/service-module.factory';

export const ReplicateModule = createServiceModule(ReplicateService, {
  additionalImports: [
    ProviderCreditAlertsModule,
    PlatformSettingsModule,
    OpenRouterModule,
  ],
});
