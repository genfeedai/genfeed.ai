import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { ProviderCreditAlertsModule } from '@api/services/integrations/_shared/provider-credit-alerts.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { ProviderBalancesService } from './provider-balances.service';

@Module({
  imports: [
    ProviderCreditAlertsModule,
    PrismaModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
  ],
  providers: [ProviderBalancesService],
  exports: [ProviderBalancesService],
})
export class ProviderBalancesModule {}
