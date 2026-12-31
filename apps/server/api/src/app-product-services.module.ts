/** Product orchestration: generation, agent, ads, queues, and sync. */

import { AdminModule } from '@api/endpoints/admin/admin.module';
import { AdsResearchModule } from '@api/endpoints/ads-research/ads-research.module';
import { AiActionsModule } from '@api/endpoints/ai-actions/ai-actions.module';
import { AnalyticsModule } from '@api/endpoints/analytics/analytics.module';
import { CoreModule } from '@api/endpoints/core/core.module';
import { CostReportingModule } from '@api/endpoints/cost-reporting/cost-reporting.module';
import { ResearchScansModule } from '@api/endpoints/research-scans/research-scans.module';
import { EventsModule } from '@api/events/events.module';
import { MemoryModule } from '@api/helpers/memory/memory.module';
import { QueuesModule } from '@api/queues/core/queues.module';
import { SelfHostedSeedModule } from '@api/seeds/self-hosted-seed.module';
import { AdsGatewayModule } from '@api/services/ads-gateway/ads-gateway.module';
import { AgentCampaignOrchestratorModule } from '@api/services/agent-campaign/agent-campaign-orchestrator.module';
import { AgentOrchestratorModule } from '@api/services/agent-orchestrator/agent-orchestrator.module';
import { AiInfluencerModule } from '@api/services/ai-influencer/ai-influencer.module';
import { BrandOsExportModule } from '@api/services/brand-os-export/brand-os-export.module';
import { ContentEngineModule } from '@api/services/content-engine/content-engine.module';
import { ContentGatewayModule } from '@api/services/content-gateway/content-gateway.module';
import { ContentOptimizationModule } from '@api/services/content-optimization/content-optimization.module';
import { ContentOrchestrationModule } from '@api/services/content-orchestration/content-orchestration.module';
import { ExpertPathModule } from '@api/services/expert-path/expert-path.module';
import { HiggsFieldModule } from '@api/services/integrations/higgsfield/higgsfield.module';
import { OpenRouterModule } from '@api/services/integrations/openrouter/openrouter.module';
import { AgentWakeModule } from '@api/services/notifications/agent-wake/agent-wake.module';
import { PushDevicesModule } from '@api/services/notifications/push-devices/push-devices.module';
import { SeoModule } from '@api/services/seo/seo.module';
import { SkillWorkflowModule } from '@api/services/skill-executor/skill-executor.module';
import { TurboContentModule } from '@api/services/turbo-content/turbo-content.module';
import { TurboRunModule } from '@api/services/turbo-run/turbo-run.module';
import { TwitterPipelineModule } from '@api/services/twitter-pipeline/twitter-pipeline.module';
import { XMentionAgentModule } from '@api/services/x-mention-agent/x-mention-agent.module';
import { SkillsProModule } from '@api/skills-pro/skills-pro.module';
import { Module } from '@nestjs/common';

@Module({
  imports: [
    TurboContentModule,
    TurboRunModule,
    BrandOsExportModule,
    ContentEngineModule,
    ContentGatewayModule,
    CostReportingModule,
    SkillWorkflowModule,
    ContentOrchestrationModule,
    ContentOptimizationModule,
    ExpertPathModule,
    SeoModule,
    HiggsFieldModule,
    AiInfluencerModule,
    AgentCampaignOrchestratorModule,
    AgentOrchestratorModule,
    AiActionsModule,
    CoreModule,
    OpenRouterModule,
    AgentWakeModule,
    PushDevicesModule,
    TwitterPipelineModule,
    XMentionAgentModule,
    SkillsProModule,
    EventsModule,
    AdminModule,
    AdsResearchModule,
    ResearchScansModule,
    AnalyticsModule,
    MemoryModule,
    AdsGatewayModule,
    QueuesModule,
    SelfHostedSeedModule,
  ],
})
export class AppProductServicesModule {}
