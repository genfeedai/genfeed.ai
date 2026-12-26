import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { stricterThreadMode } from '@api/collections/agent-threads/utils/agent-thread-sub-agent.util';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { MAX_ORCHESTRATED_STRATEGIES_PER_RUN } from '@api/services/agent-campaign/orchestrator.constants';
import { AgentContextAssemblyService } from '@api/services/agent-context-assembly/agent-context-assembly.service';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import type { AgentOrchestratorService } from '@api/services/agent-orchestrator/agent-orchestrator.service';
import { buildAgentTurnIdempotencyKey } from '@api/services/agent-orchestrator/agent-turn-acceptance.service';
import { getAgentTypeConfig } from '@api/services/agent-orchestrator/constants/agent-type-config.constant';
import type {
  AgentChatContext,
  AgentChatRequest,
  AgentTurnAcknowledgement,
} from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import { SYSTEM_PROMPT_MANAGER } from '@api/services/agent-spawn/constants/spawn-system-prompt.constant';
import {
  type HelperRunBudget,
  resolveHelperCreditBudget,
} from '@api/services/agent-spawn/helper-credit-budget.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { AgentThreadModeValue } from '@genfeedai/actions';
import {
  AgentThreadMode,
  type AgentType,
  normalizeAgentAutonomyMode,
} from '@genfeedai/contracts';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

export interface SpawnSubAgentParams {
  agentType: AgentType;
  task: string;
  credentialId?: string;
  /** The part of a budgeted run's budget the sub-agent asks for. */
  requestedCredits?: number;
  parentContext: AgentChatContext;
  /** What the run that asks for the sub-agent is itself held to. */
  parentLimits: {
    agentMode?: AgentThreadModeValue;
    autonomyMode?: string;
    /** What is left of its budget; undefined for a run without one. */
    creditBudget?: number;
    /** The model a budgeted run answers on. */
    model?: string;
    /** The agent a budgeted run counts toward. */
    strategyId?: string;
    /** True when another agent started this run, not a person. */
    isSubAgent?: boolean;
    /** Earlier asks of this run for a sub-agent, failed ones included. */
    subAgentAskCount?: number;
    /** The turn that asks. */
    runId?: string;
  };
}

/** The sub-agent an earlier run of the same turn queued for this ask. */
interface StartedSubAgent {
  creditBudget?: number;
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
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly prisma: PrismaService,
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
   *
   * A run with a credit budget gives its sub-agent a fixed part of it. The
   * sub-agent charges that on its own turns, and what it leaves is not returned.
   */
  async spawnSubAgent(params: SpawnSubAgentParams): Promise<AgentToolResult> {
    const { agentType, task, credentialId, parentContext, parentLimits } =
      params;

    if (parentLimits.isSubAgent) {
      return refusal('A sub-agent cannot start another sub-agent');
    }
    const subAgentAskCount = parentLimits.subAgentAskCount ?? 0;
    if (subAgentAskCount >= MAX_ORCHESTRATED_STRATEGIES_PER_RUN) {
      return refusal(
        `A run can ask for at most ${MAX_ORCHESTRATED_STRATEGIES_PER_RUN} sub-agents`,
      );
    }
    if (!parentLimits.runId) {
      return refusal('Only an agent run can start a sub-agent');
    }

    // Named by the run and the ask's place in it, so a turn that is run again
    // gets the sub-agent it already started, and no other ask ever does.
    const clientRequestId = `sub-agent:${parentLimits.runId}:${subAgentAskCount}`;

    const started = await this.findStarted(parentContext, clientRequestId);
    const helperBudget = await this.resolveHelperBudget(
      params,
      parentLimits.runId,
      started,
    );
    if (typeof helperBudget === 'string') return refusal(helperBudget);

    const strictestMode = stricterThreadMode(
      parentLimits.agentMode,
      await this.agentThreadsService.resolveSavedMode(parentContext.userId),
    );
    // A budgeted turn skips the plan step, so Plan would let it spend with
    // nothing confirmed: it confirms each spend instead.
    const agentMode =
      helperBudget && strictestMode === AgentThreadMode.PLAN
        ? AgentThreadMode.MANUAL
        : strictestMode;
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

    const brandModel = brandContext?.defaultModel;
    const nonWriting =
      await this.agentChatModelRegistry.findNonWritingModelKeys([brandModel]);
    const model =
      (helperBudget && parentLimits.model) ||
      (brandModel && !nonWriting.has(brandModel) ? brandModel : undefined) ||
      (await this.agentChatModelRegistry.getDefaultModelKey());
    // The same balance the sub-agent's first turn will ask for, so an
    // organization that is out of credits is not left with a queued failure.
    const hasCredits =
      await this.creditsUtilsService.checkOrganizationCreditsAvailable(
        parentContext.organizationId,
        await this.agentChatModelRegistry.getMaximumRoundCredits(
          model,
          parentContext.organizationId,
        ),
      );
    if (!hasCredits && !started) {
      return refusal('Not enough credits to start a sub-agent');
    }

    const request: AgentChatRequest = {
      agentMode,
      agentType,
      ...(brandId ? { brandId } : {}),
      clientRequestId,
      content: task,
      isSubAgent: true,
      model,
      source: 'agent',
      systemPromptOverride,
    };
    // An earlier run of this turn already counts what it set aside.
    const allocatedCredits = started ? 0 : (helperBudget?.creditBudget ?? 0);
    let acknowledgement: AgentTurnAcknowledgement;
    try {
      acknowledgement = await this.orchestratorService.chat(
        request,
        parentContext,
        {
          autonomyMode: normalizeAgentAutonomyMode(parentLimits.autonomyMode),
          ...(helperBudget ? { budget: helperBudget } : {}),
        },
      );
    } catch (error: unknown) {
      if (!allocatedCredits) throw error;
      // It may have been queued before the failure, and would still spend.
      const isQueued = await this.findStarted(parentContext, clientRequestId);
      return {
        ...refusal(error instanceof Error ? error.message : String(error)),
        allocatedCredits: isQueued ? allocatedCredits : 0,
      };
    }

    // The turn is queued, not executed inline — the owning workflow execution
    // bills its own credits, so the spawn call itself costs nothing.
    return {
      ...(helperBudget ? { allocatedCredits } : {}),
      creditsUsed: 0,
      data: {
        agentType,
        ...(helperBudget ? { creditBudget: helperBudget.creditBudget } : {}),
        executionId: acknowledgement.executionId,
        status: acknowledgement.status,
        threadId: acknowledgement.threadId,
      },
      success: true,
    };
  }

  /**
   * The budget the sub-agent starts with: the one it was given before when this
   * turn is run again, otherwise a new part of what its parent has left. A
   * string says why there is none to give.
   */
  private async resolveHelperBudget(
    { parentContext, parentLimits, requestedCredits }: SpawnSubAgentParams,
    parentRunId: string,
    started: StartedSubAgent | null,
  ): Promise<HelperRunBudget | string | undefined> {
    const remainingCredits = parentLimits.creditBudget;
    if (remainingCredits === undefined) return undefined;
    const { model, strategyId } = parentLimits;
    if (!strategyId || !model) {
      return 'Only an agent run with its own limits can share its budget';
    }
    const grant = { parentRunId, strategyId };
    if (started) {
      return started.creditBudget === undefined
        ? undefined
        : { ...grant, creditBudget: started.creditBudget };
    }
    const creditBudget = resolveHelperCreditBudget({
      askCount: parentLimits.subAgentAskCount ?? 0,
      remainingCredits,
      requestedCredits,
    });
    const roundCredits =
      await this.agentChatModelRegistry.getMaximumRoundCredits(
        model,
        parentContext.organizationId,
      );
    return creditBudget > 0 && creditBudget >= roundCredits
      ? { ...grant, creditBudget }
      : `A sub-agent would get ${creditBudget} credits of this run's budget, but one answer can cost ${roundCredits}`;
  }

  private async findStarted(
    context: AgentChatContext,
    clientRequestId: string,
  ): Promise<StartedSubAgent | null> {
    const execution = await this.prisma.workflowExecution.findFirst({
      select: { result: true },
      where: scopedWhere(context.organizationId, {
        idempotencyKey: buildAgentTurnIdempotencyKey(
          context.organizationId,
          context.idempotencyUserId ?? context.userId,
          clientRequestId,
        ),
      }),
    });
    if (!execution) return null;
    const { creditBudget } = readRecord(
      readRecord(readRecord(execution.result).inputValues).request,
    );
    return typeof creditBudget === 'number' ? { creditBudget } : {};
  }
}
