import { PlatformSettingsModule } from '@api/collections/platform-settings/platform-settings.module';
import { UnitEconomicsService } from '@api/endpoints/admin/unit-economics/unit-economics.service';
import { AdminRecapService } from '@api/services/admin-recap/admin-recap.service';
import { NotificationsModule } from '@api/services/notifications/notifications.module';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { ConfigModule } from '@libs/config/config.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [AdminRecapService],
  imports: [
    ConfigModule,
    LoggerModule,
    NotificationsModule,
    PlatformSettingsModule,
    PrismaModule,
  ],
  providers: [AdminRecapService, UnitEconomicsService],
})
export class AdminRecapModule {}
