import { AgentStrategyPerformanceModule } from '@api/collections/agent-strategies/agent-strategy-performance.module';
/**
 * Agent Strategies Module
 * Manages proactive AI agent strategy configurations.
 * Stores schedule, content mix, engagement, and budget settings for autonomous agents.
 */

import { ActivitiesModule } from '@api/collections/activities/activities.module';
import { AgentStrategiesCoreModule } from '@api/collections/agent-strategies/agent-strategies-core.module';
import { AgentStrategiesController } from '@api/collections/agent-strategies/controllers/agent-strategies.controller';
import { BrandContentAgentsController } from '@api/collections/agent-strategies/controllers/brand-content-agents.controller';
import { AgentStrategyAutopilotService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot.service';
import { AgentStrategyAutopilotExecutionService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot-execution.service';
import { AgentStrategyAutopilotPlanningService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot-planning.service';
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { AgentStrategyWorkflowRunService } from '@api/collections/agent-strategies/services/agent-strategy-workflow-run.service';
import { BrandsCoreModule } from '@api/collections/brands/brands-core.module';
import { ContentPerformanceModule } from '@api/collections/content-performance/content-performance.module';
import { CredentialsCoreModule } from '@api/collections/credentials/credentials-core.module';
import { EvaluationsModule } from '@api/collections/evaluations/evaluations.module';
import { MembersModule } from '@api/collections/members/members.module';
import { NewsRadarModule } from '@api/collections/news-radar/news-radar.module';
import { OptimizersModule } from '@api/collections/optimizers/optimizers.module';
import { PostAccountFanoutModule } from '@api/collections/posts/post-account-fanout.module';
import { PostsCoreModule } from '@api/collections/posts/posts-core.module';
import { TrendsModule } from '@api/collections/trends/trends.module';
import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { AutonomousPublishingModule } from '@api/services/autonomous-publishing/autonomous-publishing.module';
import { ContentGatewayModule } from '@api/services/content-gateway/content-gateway.module';
import { TurboRunModule } from '@api/services/turbo-run/turbo-run.module';
import { Module } from '@nestjs/common';

@Module({
  controllers: [AgentStrategiesController, BrandContentAgentsController],
  exports: [
    AgentStrategyPerformanceModule,
    AgentStrategiesCoreModule,
    AgentStrategyAutopilotService,
    AgentStrategyWorkflowRunService,
  ],
  imports: [
    AgentStrategyPerformanceModule,
    AgentStrategiesCoreModule,
    ActivitiesModule,
    AutonomousPublishingModule,
    BrandsCoreModule,
    MembersModule,
    ContentGatewayModule,
    TurboRunModule,
    ContentPerformanceModule,
    CredentialsCoreModule,
    EvaluationsModule,
    NewsRadarModule,
    OptimizersModule,
    OrganizationModuleAccessModule,
    PostAccountFanoutModule,
    PostsCoreModule,
    TrendsModule,
  ],
  providers: [
    AgentStrategyAutopilotExecutionService,
    AgentStrategyAutopilotPlanningService,
    AgentStrategyAutopilotService,
    AgentStrategySpendService,
    AgentStrategyWorkflowRunService,
    RolesGuard,
  ],
})
export class AgentStrategiesModule {}
