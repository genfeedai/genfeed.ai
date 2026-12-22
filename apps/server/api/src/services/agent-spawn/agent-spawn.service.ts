import { randomUUID } from 'node:crypto';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { stricterThreadMode } from '@api/collections/agent-threads/utils/agent-thread-sub-agent.util';
import { MAX_ORCHESTRATED_STRATEGIES_PER_RUN } from '@api/services/agent-campaign/orchestrator.constants';
import { AgentContextAssemblyService } from '@api/services/agent-context-assembly/agent-context-assembly.service';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import type { AgentOrchestratorService } from '@api/services/agent-orchestrator/agent-orchestrator.service';
import { getAgentTypeConfig } from '@api/services/agent-orchestrator/constants/agent-type-config.constant';
import type { AgentChatContext } from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import { SYSTEM_PROMPT_MANAGER } from '@api/services/agent-spawn/constants/spawn-system-prompt.constant';
import type { AgentThreadModeValue } from '@genfeedai/actions';
import { AgentType } from '@genfeedai/contracts';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

export interface SpawnSubAgentParams {
  agentType: AgentType;
  task: string;
  credentialId?: string;
  parentContext: AgentChatContext;
  /** What the run that asks for the sub-agent is itself held to. */
  parentLimits: {
    agentMode?: AgentThreadModeValue;
    creditBudget?: number;
    /** True when another agent started this run, not a person. */
    isSubAgent?: boolean;
    /** Sub-agents this run has already started. */
    startedSubAgentCount?: number;
  };
}

function refusal(error: string): AgentToolResult {
  return { creditsUsed: 0, error, success: false };
}

@Traced()
@Injectable()
export class AgentSpawnService implements OnModuleInit {
  private readonly constructorName = String(this.constructor.name);
  private orchestratorService!: AgentOrchestratorService;

  constructor(
    private readonly loggerService: LoggerService,
    private readonly contextAssemblyService: AgentContextAssemblyService,
    private readonly agentChatModelRegistry: AgentChatModelRegistryService,
    private readonly agentThreadsService: AgentThreadsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async onModuleInit() {
    const { AgentOrchestratorService } = await import(
      '@api/services/agent-orchestrator/agent-orchestrator.service'
    );
    this.orchestratorService = this.moduleRef.get(AgentOrchestratorService, {
      strict: false,
    });
  }

  /**
   * The only place an agent creates another. The sub-agent keeps the user,
   * brand and API key of its parent and never runs in a freer mode. The run
   * that starts it on its task cannot start agents of its own; a person who
   * follows up in its thread can.
   */
  async spawnSubAgent(params: SpawnSubAgentParams): Promise<AgentToolResult> {
    const { agentType, task, credentialId, parentContext, parentLimits } =
      params;

    // A sub-agent charges on its own turns, outside its parent's budget.
    if (parentLimits.creditBudget !== undefined) {
      return refusal('A run with a credit budget cannot start a sub-agent');
    }
    if (parentLimits.isSubAgent) {
      return refusal('A sub-agent cannot start another sub-agent');
    }
    if (
      (parentLimits.startedSubAgentCount ?? 0) >=
      MAX_ORCHESTRATED_STRATEGIES_PER_RUN
    ) {
      return refusal(
        `A run can start at most ${MAX_ORCHESTRATED_STRATEGIES_PER_RUN} sub-agents`,
      );
    }

    const agentMode = stricterThreadMode(
      parentLimits.agentMode,
      await this.agentThreadsService.resolveSavedMode(parentContext.userId),
    );
    const brandId = parentContext.scope?.brandId;

    const typeConfig = getAgentTypeConfig(agentType);

    const brandContext = await this.contextAssemblyService.assembleContext({
      brandId,
      credentialId,
      layers: {
        brandGuidance: true,
        brandIdentity: true,
        brandMemory: true,
        performancePatterns: true,
        ragContext: true,
        recentPosts: true,
      },
      organizationId: parentContext.organizationId,
      query: task,
      userId: parentContext.userId,
    });

    const basePrompt =
      SYSTEM_PROMPT_MANAGER.replace(
        '{{date}}',
        new Date().toISOString().split('T')[0],
      ) + (typeConfig.systemPromptSuffix ?? '');
    const systemPromptOverride = brandContext
      ? this.contextAssemblyService.buildSystemPrompt(basePrompt, brandContext)
      : basePrompt;

    this.loggerService.log(
      `${this.constructorName} spawning ${agentType} sub-agent`,
      { agentType, credentialId, organizationId: parentContext.organizationId },
    );

    const acknowledgement = await this.orchestratorService.chat(
      {
        agentMode,
        agentType,
        ...(brandId ? { brandId } : {}),
        // Every queued turn needs one; each spawn is its own turn.
        clientRequestId: randomUUID(),
        content: task,
        isSubAgent: true,
        model:
          brandContext?.defaultModel ||
          (await this.agentChatModelRegistry.getDefaultModelKey()),
        source: 'agent',
        systemPromptOverride,
      },
      parentContext,
    );

    // The turn is queued, not executed inline — the owning workflow execution
    // bills its own credits, so the spawn call itself costs nothing.
    return {
      creditsUsed: 0,
      data: {
        agentType,
        executionId: acknowledgement.executionId,
        status: acknowledgement.status,
        threadId: acknowledgement.threadId,
      },
      success: true,
    };
  }
}
