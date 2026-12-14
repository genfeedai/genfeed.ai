import { Module } from '@nestjs/common';
import { InternalApiKeyGuard } from '@notifications/guards/internal-api-key.guard';
import { ExpoPushService } from '@notifications/services/expo-push/expo-push.service';
import { PushDeliveriesController } from '@notifications/services/expo-push/push-deliveries.controller';
import { SharedModule } from '@notifications/shared/shared.module';

@Module({
  controllers: [PushDeliveriesController],
  exports: [ExpoPushService],
  imports: [SharedModule],
  providers: [InternalApiKeyGuard, ExpoPushService],
})
export class ExpoPushModule {}
