import { ByokModule } from '@api/services/byok/byok.module';
import { VexqoAdsService } from '@api/services/integrations/vexqo/vexqo-ads.service';
import { createServiceModule } from '@api/shared/service-module.factory';
import { HttpModule } from '@nestjs/axios';

export const VexqoModule = createServiceModule(VexqoAdsService, {
  additionalImports: [
    ByokModule,
    HttpModule.register({ timeout: 120_000, maxRedirects: 0 }),
  ],
});
