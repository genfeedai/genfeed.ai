import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { OutputQualityController } from '@api/endpoints/admin/output-quality/output-quality.controller';
import { OutputQualityService } from '@api/endpoints/admin/output-quality/output-quality.service';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [OutputQualityController],
  imports: [PrismaModule],
  providers: [IpWhitelistGuard, OutputQualityService, SuperAdminGuard],
})
export class AdminOutputQualityModule {}
