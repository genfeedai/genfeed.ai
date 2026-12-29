import { CreditsModule } from '@api/collections/credits/credits.module';
import { UsageWeekService } from '@api/services/usage-week/usage-week.service';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [UsageWeekService],
  imports: [CreditsModule, LoggerModule, PrismaModule],
  providers: [UsageWeekService],
})
export class UsageWeekModule {}
