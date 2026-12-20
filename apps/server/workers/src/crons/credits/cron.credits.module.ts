import { CreatorPaymentsModule } from '@api/collections/creator-payments/creator-payments.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { ReferralsModule } from '@api/collections/referrals/referrals.module';
import { CacheModule } from '@api/services/cache/cache.module';
import { LifetimeDealModule } from '@api/services/lifetime-deal/lifetime-deal.module';
import { UsageWeekModule } from '@api/services/usage-week/usage-week.module';
import { Module } from '@nestjs/common';
import { CronCreditsService } from '@workers/crons/credits/cron.credits.service';

@Module({
  exports: [CronCreditsService],
  imports: [
    CacheModule,
    CreatorPaymentsModule,
    CreditsModule,
    LifetimeDealModule,
    ReferralsModule,
    UsageWeekModule,
  ],
  providers: [CronCreditsService],
})
export class CronCreditsModule {}
