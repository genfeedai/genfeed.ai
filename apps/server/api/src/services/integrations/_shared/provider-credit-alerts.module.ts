import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { CacheModule } from '@api/services/cache/cache.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { Module } from '@nestjs/common';
import { ProviderCreditAlerts } from './provider-credit-alerts.service';
import { ProviderCreditReporter } from './provider-credit-reporter';

@Module({
  imports: [ActivityRecordingModule, CacheModule, PrismaModule],
  providers: [
    ProviderCreditAlerts,
    { provide: ProviderCreditReporter, useExisting: ProviderCreditAlerts },
  ],
  exports: [ProviderCreditAlerts, ProviderCreditReporter],
})
export class ProviderCreditAlertsModule {}
