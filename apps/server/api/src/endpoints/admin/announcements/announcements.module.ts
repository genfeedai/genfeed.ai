import { AnnouncementsCollectionModule } from '@api/collections/announcements/announcements.collection.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { WorkflowsModule } from '@api/collections/workflows/workflows.module';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { AnnouncementsController } from '@api/endpoints/admin/announcements/announcements.controller';
import { AdminAnnouncementsService } from '@api/endpoints/admin/announcements/announcements.service';
import { DiscordAnnouncementSenderService } from '@api/endpoints/admin/announcements/discord-announcement-sender.service';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { ProviderCreditAlertsModule } from '@api/services/integrations/_shared/provider-credit-alerts.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [AnnouncementsController],
  imports: [
    ProviderCreditAlertsModule,
    AnnouncementsCollectionModule,
    CredentialsCoreModule,
    WorkflowsModule,
  ],
  providers: [
    AdminAnnouncementsService,
    DiscordAnnouncementSenderService,
    IpWhitelistGuard,
    SuperAdminGuard,
  ],
})
export class AdminAnnouncementsModule {}
