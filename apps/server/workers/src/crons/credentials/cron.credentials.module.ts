import { CredentialsModule } from '@api/collections/credentials/credentials.module';
import { CredentialRefresherRegistry } from '@api/collections/credentials/services/credential-refresher.registry';
import { FanvueModule } from '@api/services/integrations/fanvue/fanvue.module';
import { GoogleSearchConsoleModule } from '@api/services/integrations/google-search-console/google-search-console.module';
import { SnapchatModule } from '@api/services/integrations/snapchat/snapchat.module';
import { CREDENTIAL_REFRESH_QUEUE } from '@genfeedai/contracts/queue';
import { BullModule } from '@nestjs/bullmq';
import { forwardRef, Module } from '@nestjs/common';
import { CronCredentialsService } from '@workers/crons/credentials/cron.credentials.service';
import { SocialIntegrationsModule } from '@workers/services/social-integrations.module';

@Module({
  exports: [CronCredentialsService],
  imports: [
    forwardRef(() => CredentialsModule),
    SocialIntegrationsModule,
    GoogleSearchConsoleModule,
    SnapchatModule,
    FanvueModule,
    BullModule.registerQueue({ name: CREDENTIAL_REFRESH_QUEUE }),
  ],
  providers: [CredentialRefresherRegistry, CronCredentialsService],
})
export class CronCredentialsModule {}
