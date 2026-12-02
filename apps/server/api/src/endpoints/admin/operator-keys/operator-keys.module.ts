import { ApiKeysModule } from '@api/collections/api-keys/api-keys.module';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { AdminOperatorKeysController } from '@api/endpoints/admin/operator-keys/operator-keys.controller';
import { AdminOperatorKeysService } from '@api/endpoints/admin/operator-keys/operator-keys.service';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [AdminOperatorKeysController],
  imports: [ApiKeysModule, PrismaModule],
  providers: [AdminOperatorKeysService, IpWhitelistGuard, SuperAdminGuard],
})
export class AdminOperatorKeysModule {}
