import { WorkflowAgentEventExecutorRegistrarService } from '@api/collections/workflows/services/workflow-agent-event-executor-registrar.service';
import { WorkflowAutomationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-automation-executor-registrar.service';
import { WorkflowContentExecutorRegistrarService } from '@api/collections/workflows/services/workflow-content-executor-registrar.service';
import { WorkflowCoreExecutorRegistrarService } from '@api/collections/workflows/services/workflow-core-executor-registrar.service';
import { WorkflowLipSyncExecutorRegistrarService } from '@api/collections/workflows/services/workflow-lip-sync-executor-registrar.service';
import { WorkflowMediaGenerationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-generation-executor-registrar.service';
import { WorkflowMediaProcessingExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-processing-executor-registrar.service';
import { WorkflowSocialExecutorRegistrarService } from '@api/collections/workflows/services/workflow-social-executor-registrar.service';
import { WorkflowStoryExecutorRegistrarService } from '@api/collections/workflows/services/workflow-story-executor-registrar.service';
import { WorkflowTrendPublishExecutorRegistrarService } from '@api/collections/workflows/services/workflow-trend-publish-executor-registrar.service';
import { WorkflowVideoEffectExecutorRegistrarService } from '@api/collections/workflows/services/workflow-video-effect-executor-registrar.service';
import type { WorkflowEngine } from '@genfeedai/workflows/engine';
import { Injectable } from '@nestjs/common';

@Injectable()
export class WorkflowEngineExecutorRegistryService {
  constructor(
    private readonly core: WorkflowCoreExecutorRegistrarService,
    private readonly social: WorkflowSocialExecutorRegistrarService,
    private readonly mediaProcessing: WorkflowMediaProcessingExecutorRegistrarService,
    private readonly mediaGeneration: WorkflowMediaGenerationExecutorRegistrarService,
    private readonly content: WorkflowContentExecutorRegistrarService,
    private readonly automation: WorkflowAutomationExecutorRegistrarService,
    private readonly trendPublish: WorkflowTrendPublishExecutorRegistrarService,
    private readonly lipSync: WorkflowLipSyncExecutorRegistrarService,
    private readonly agentEvent: WorkflowAgentEventExecutorRegistrarService,
    private readonly videoEffect: WorkflowVideoEffectExecutorRegistrarService,
    private readonly story: WorkflowStoryExecutorRegistrarService,
  ) {}

  register(engine: WorkflowEngine): void {
    this.core.register(engine);
    this.social.register(engine);
    this.mediaProcessing.register(engine);
    this.mediaGeneration.register(engine);
    this.lipSync.register(engine);
    this.content.register(engine);
    this.automation.register(engine);
    this.trendPublish.register(engine);
    this.agentEvent.register(engine);
    this.videoEffect.register(engine);
    this.story.register(engine);
  }
}
