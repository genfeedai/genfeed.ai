import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { DistributionsCoreModule } from '@api/collections/distributions/distributions-core.module';
import { WorkflowsModule } from '@api/collections/workflows/workflows.module';
import { TelegramDistributionService } from '@api/services/distribution/telegram/telegram-distribution.service';
import { TelegramBotApiModule } from '@api/services/integrations/telegram/telegram-bot-api.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [TelegramDistributionService],
  imports: [
    BrandAccessModule,
    TelegramBotApiModule,
    LoggerModule,
    CredentialsCoreModule,
    DistributionsCoreModule,
    WorkflowsModule,
  ],
  providers: [TelegramDistributionService],
})
export class TelegramDistributionModule {}
