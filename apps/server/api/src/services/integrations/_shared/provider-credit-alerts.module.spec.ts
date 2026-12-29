import { AdminAnnouncementsModule } from '@api/endpoints/admin/announcements/announcements.module';
import { ProviderBalancesModule } from '@api/endpoints/admin/economics/provider-balances.module';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { CacheModule } from '@api/services/cache/cache.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { Module } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { AnthropicModule } from '../anthropic/anthropic.module';
import { ApifyModule } from '../apify/apify.module';
import { ProviderCreditAlertsModule } from './provider-credit-alerts.module';
import { ProviderCreditAlerts } from './provider-credit-alerts.service';
import { ProviderCreditReporter } from './provider-credit-reporter';

@Module({})
class OfflineModule {}

describe('credit reporting module boundaries', () => {
  it.each([
    AdminAnnouncementsModule,
    ProviderBalancesModule,
    AnthropicModule,
    ApifyModule,
  ])('exposes the shared alert service to %s', async (owner) => {
    const imports: Array<typeof ProviderCreditAlertsModule> =
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, owner);
    const alerts = imports.filter(
      (entry) => entry === ProviderCreditAlertsModule,
    );
    const module = await Test.createTestingModule({
      imports: alerts,
      providers: [
        {
          provide: 'consumer',
          inject: [ProviderCreditReporter, ProviderCreditAlerts],
          useFactory: (
            reporter: ProviderCreditReporter,
            alerts: ProviderCreditAlerts,
          ) => ({ reporter, alerts }),
        },
      ],
    })
      .overrideModule(ActivityRecordingModule)
      .useModule(OfflineModule)
      .overrideModule(CacheModule)
      .useModule(OfflineModule)
      .overrideModule(PrismaModule)
      .useModule(OfflineModule)
      .overrideProvider(ProviderCreditAlerts)
      .useValue({ refused: vi.fn() })
      .compile();
    try {
      const { reporter, alerts } = module.get('consumer');
      expect(reporter).toBe(alerts);
      expect(reporter.refused).toBeDefined();
    } finally {
      await module.close();
    }
  });
});
