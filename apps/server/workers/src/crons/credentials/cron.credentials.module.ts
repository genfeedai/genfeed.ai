import { CredentialsModule } from '@api/collections/credentials/credentials.module';
import { GoogleSearchConsoleModule } from '@api/services/integrations/google-search-console/google-search-console.module';
import { CREDENTIAL_REFRESH_QUEUE } from '@genfeedai/contracts/queue';
import { BullModule } from '@nestjs/bullmq';
import { forwardRef, Module } from '@nestjs/common';
import { CronCredentialsService } from '@workers/crons/credentials/cron.credentials.service';
import { CronOrganicSearchService } from '@workers/crons/credentials/cron.organic-search.service';
import { SocialIntegrationsModule } from '@workers/services/social-integrations.module';

@Module({
  exports: [CronCredentialsService, CronOrganicSearchService],
  imports: [
    forwardRef(() => CredentialsModule),
    SocialIntegrationsModule,
    GoogleSearchConsoleModule,
    BullModule.registerQueue({ name: CREDENTIAL_REFRESH_QUEUE }),
  ],
  providers: [CronCredentialsService, CronOrganicSearchService],
})
export class CronCredentialsModule {}
