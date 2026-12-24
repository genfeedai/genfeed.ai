import { AgentMessagesModule } from '@api/collections/agent-messages/agent-messages.module';
import { AgentThreadsModule } from '@api/collections/agent-threads/agent-threads.module';
import { AgentDevicesController } from '@api/collections/agent-threads/controllers/agent-devices.controller';
import { AgentLocalTurnsController } from '@api/collections/agent-threads/controllers/agent-local-turns.controller';
import { AgentPermissionRequestsController } from '@api/collections/agent-threads/controllers/agent-permission-requests.controller';
import { AgentRemoteMessagesController } from '@api/collections/agent-threads/controllers/agent-remote-messages.controller';
import { AgentThreadTurnsController } from '@api/collections/agent-threads/controllers/agent-thread-turns.controller';
import { AgentDevicesService } from '@api/collections/agent-threads/services/agent-devices.service';
import { AgentLocalTurnLiveService } from '@api/collections/agent-threads/services/agent-local-turn-live.service';
import { AgentPermissionRequestsService } from '@api/collections/agent-threads/services/agent-permission-requests.service';
import { AgentRemoteMessagesService } from '@api/collections/agent-threads/services/agent-remote-messages.service';
import { MembersModule } from '@api/collections/members/members.module';
import { MentionsModule } from '@api/collections/mentions/mentions.module';
import { UsersCoreModule } from '@api/collections/users/users-core.module';
import { AgentStreamPublisherModule } from '@api/services/agent-orchestrator/agent-stream-publisher.module';
import { Module } from '@nestjs/common';

/**
 * Turns written to a thread from outside the cloud runtime. Apart from
 * `AgentThreadsModule` because the publisher that shows them live imports it.
 */
@Module({
  controllers: [
    AgentThreadTurnsController,
    AgentLocalTurnsController,
    AgentDevicesController,
    AgentPermissionRequestsController,
    AgentRemoteMessagesController,
  ],
  imports: [
    AgentThreadsModule,
    AgentMessagesModule,
    MembersModule,
    MentionsModule,
    UsersCoreModule,
    AgentStreamPublisherModule,
  ],
  providers: [
    AgentLocalTurnLiveService,
    AgentDevicesService,
    AgentPermissionRequestsService,
    AgentRemoteMessagesService,
  ],
})
export class AgentThreadTurnsModule {}
