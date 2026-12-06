import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { ScheduledConversationRunnerService } from '@api/collections/scheduled-conversations/services/scheduled-conversation-runner.service';
import { ScheduledConversationsService } from '@api/collections/scheduled-conversations/services/scheduled-conversations.service';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { AgentOrchestratorModule } from '@api/services/agent-orchestrator/agent-orchestrator.module';
import { forwardRef, Module } from '@nestjs/common';

/**
 * Scheduled conversation storage and runs, without the HTTP controller, so the
 * workers can handle `scheduled-conversation-fire` jobs.
 */
@Module({
  exports: [ScheduledConversationRunnerService, ScheduledConversationsService],
  imports: [
    forwardRef(() => AgentOrchestratorModule),
    BrandAccessModule,
    OrganizationModuleAccessModule,
    WorkflowsCoreModule,
  ],
  providers: [
    ScheduledConversationRunnerService,
    ScheduledConversationsService,
  ],
})
export class ScheduledConversationsCoreModule {}
