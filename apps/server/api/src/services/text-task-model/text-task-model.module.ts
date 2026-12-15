import { AgentChatModelRegistryModule } from '@api/services/agent-orchestrator/agent-chat-model-registry.module';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { PrismaModule } from '@api/shared/modules/prisma/prisma.module';
import { Module } from '@nestjs/common';

@Module({
  exports: [TextTaskModelService],
  imports: [AgentChatModelRegistryModule, PrismaModule],
  providers: [TextTaskModelService],
})
export class TextTaskModelModule {}
