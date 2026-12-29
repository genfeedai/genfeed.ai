import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { OutreachCampaignsService } from '@api/collections/outreach-campaigns/services/outreach-campaigns.service';
import { OutreachDispatcherService } from '@api/collections/outreach-campaigns/services/outreach-dispatcher.service';
import { AutonomousProducerInstallModule } from '@api/collections/workflows/autonomous-producers/autonomous-producer-install.module';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { Module } from '@nestjs/common';

/** Outreach campaign persistence only. Execution stays on CampaignModule. */
@Module({
  exports: [OutreachCampaignsService],
  imports: [
    AutonomousProducerInstallModule,
    BrandAccessModule,
    OrganizationModuleAccessModule,
  ],
  providers: [OutreachCampaignsService, OutreachDispatcherService],
})
export class OutreachCampaignsCoreModule {}
