import { Module } from '@nestjs/common';
import { InternalApiKeyGuard } from '@notifications/guards/internal-api-key.guard';
import { ApnsService } from '@notifications/services/apns/apns.service';
import { PushDeliveriesController } from '@notifications/services/apns/push-deliveries.controller';
import { SharedModule } from '@notifications/shared/shared.module';

@Module({
  controllers: [PushDeliveriesController],
  imports: [SharedModule],
  providers: [InternalApiKeyGuard, ApnsService],
})
export class ApnsModule {}
