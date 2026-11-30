import { WorkflowCatalogPinModule } from '@api/collections/workflows/workflow-catalog-pin.module';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { Module } from '@nestjs/common';
import { AdminWorkflowSyncController } from './workflow-sync.controller';
import { AdminWorkflowSyncService } from './workflow-sync.service';

@Module({
  controllers: [AdminWorkflowSyncController],
  imports: [WorkflowCatalogPinModule],
  providers: [AdminWorkflowSyncService, IpWhitelistGuard, SuperAdminGuard],
})
export class AdminWorkflowSyncModule {}
