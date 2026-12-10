import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { EventOrdersReportController } from '@api/endpoints/admin/event-orders/event-orders-report.controller';
import { EventOrdersReportService } from '@api/endpoints/admin/event-orders/event-orders-report.service';
import { AdminAccessGuard } from '@api/endpoints/admin/guards/admin-access.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [EventOrdersReportController],
  imports: [PrismaModule],
  providers: [
    EventOrdersReportService,
    AdminAccessGuard,
    IpWhitelistGuard,
    SuperAdminGuard,
  ],
})
export class AdminEventOrdersModule {}
