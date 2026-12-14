import { MembersModule } from '@api/collections/members/members.module';
import { NotificationsModule } from '@api/services/notifications/notifications.module';
import { PushDevicesController } from '@api/services/notifications/push-devices/push-devices.controller';
import { Module } from '@nestjs/common';

@Module({
  controllers: [PushDevicesController],
  imports: [MembersModule, NotificationsModule],
})
export class PushDevicesModule {}
