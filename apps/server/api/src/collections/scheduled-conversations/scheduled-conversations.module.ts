import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { ScheduledConversationsController } from '@api/collections/scheduled-conversations/controllers/scheduled-conversations.controller';
import { ScheduledConversationRunnerService } from '@api/collections/scheduled-conversations/services/scheduled-conversation-runner.service';
import { ScheduledConversationsService } from '@api/collections/scheduled-conversations/services/scheduled-conversations.service';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { AgentOrchestratorModule } from '@api/services/agent-orchestrator/agent-orchestrator.module';
import { Module } from '@nestjs/common';

/**
 * Scheduled agent conversations: the CRUD and Run now routes of the Automation
 * Scheduled page. The workers register the same two services to handle each
 * `scheduled-conversation-fire` job.
 */
@Module({
  controllers: [ScheduledConversationsController],
  imports: [
    AgentOrchestratorModule,
    BrandAccessModule,
    OrganizationModuleAccessModule,
    WorkflowsCoreModule,
  ],
  providers: [
    ScheduledConversationRunnerService,
    ScheduledConversationsService,
  ],
})
export class ScheduledConversationsModule {}
