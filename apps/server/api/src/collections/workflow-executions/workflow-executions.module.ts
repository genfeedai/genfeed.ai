import { AgentStrategiesCoreModule } from '@api/collections/agent-strategies/agent-strategies-core.module';
/**
 * Workflow Executions Module
 * Tracks execution history for workflows including node-by-node results,
 * duration, status, and error information.
 */
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { AgentThreadsModule } from '@api/collections/agent-threads/agent-threads.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { UsersModule } from '@api/collections/users/users.module';
import { AgentRunCancelController } from '@api/collections/workflow-executions/controllers/agent-run-cancel.controller';
import { InternalWorkflowExecutionsController } from '@api/collections/workflow-executions/controllers/internal-workflow-executions.controller';
import { WorkflowExecutionOutputsController } from '@api/collections/workflow-executions/controllers/workflow-execution-outputs.controller';
import { WorkflowExecutionsController } from '@api/collections/workflow-executions/controllers/workflow-executions.controller';
import { StalePendingSystemExecutionFinderService } from '@api/collections/workflow-executions/services/stale-pending-system-execution-finder.service';
import { WorkflowExecutionCancellationIntentService } from '@api/collections/workflow-executions/services/workflow-execution-cancellation-intent.service';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowExecutionAuthorizationService } from '@api/collections/workflows/services/workflow-execution-authorization.service';
import { WorkflowsCoreModule } from '@api/collections/workflows/workflows-core.module';
import { AdminApiKeyGuard } from '@api/helpers/guards/admin-api-key/admin-api-key.guard';
import { ActivityRecordingModule } from '@api/services/activity-recording/activity-recording.module';
import { WebhookClientModule } from '@api/services/webhook-client/webhook-client.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [
    AgentRunCancelController,
    WorkflowExecutionOutputsController,
    WorkflowExecutionsController,
    InternalWorkflowExecutionsController,
  ],
  exports: [
    WorkflowExecutionsService,
    WorkflowExecutionCancellationIntentService,
    StalePendingSystemExecutionFinderService,
  ],
  imports: [
    ActivityRecordingModule,
    AgentStrategiesCoreModule,
    CreditsModule,
    AgentThreadsModule,
    IngredientsModule,
    WorkflowsCoreModule,
    UsersModule,
    WebhookClientModule,
  ],
  providers: [
    AdminApiKeyGuard,
    AgentStrategySpendService,
    WorkflowExecutionAuthorizationService,
    WorkflowExecutionsService,
    WorkflowExecutionCancellationIntentService,
    StalePendingSystemExecutionFinderService,
  ],
})
export class WorkflowExecutionsModule {}
