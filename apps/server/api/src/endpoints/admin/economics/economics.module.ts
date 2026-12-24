import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { EconomicsController } from '@api/endpoints/admin/economics/economics.controller';
import { EconomicsService } from '@api/endpoints/admin/economics/economics.service';
import { ProviderBalancesService } from '@api/endpoints/admin/economics/provider-balances.service';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

@Module({
  controllers: [EconomicsController],
  imports: [
    PrismaModule,
    HttpModule.register({ timeout: DEFAULT_HTTP_TIMEOUT_MS }),
  ],
  providers: [
    EconomicsService,
    ProviderBalancesService,
    IpWhitelistGuard,
    SuperAdminGuard,
  ],
})
export class AdminEconomicsModule {}
