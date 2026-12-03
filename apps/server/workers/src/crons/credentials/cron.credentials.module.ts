import { CredentialsModule } from '@api/collections/credentials/credentials.module';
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
    BullModule.registerQueue({ name: CREDENTIAL_REFRESH_QUEUE }),
  ],
  providers: [CronCredentialsService],
})
export class CronCredentialsModule {}
