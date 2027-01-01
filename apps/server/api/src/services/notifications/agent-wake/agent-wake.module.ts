import { MembersModule } from '@api/collections/members/members.module';
import { AgentWakeController } from '@api/services/notifications/agent-wake/agent-wake.controller';
import { NotificationsModule } from '@api/services/notifications/notifications.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [AgentWakeController],
  imports: [MembersModule, NotificationsModule],
})
export class AgentWakeModule {}
