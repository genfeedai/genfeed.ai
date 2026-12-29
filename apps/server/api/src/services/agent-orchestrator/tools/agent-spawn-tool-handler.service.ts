import type { AgentChatContext } from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentToolMutationAuthorizationService } from '@api/services/agent-orchestrator/tools/agent-tool-mutation-authorization.service';
import {
  AgentSpawnService,
  type SpawnSubAgentParams,
} from '@api/services/agent-spawn/agent-spawn.service';
import { readRequestedHelperCredits } from '@api/services/agent-spawn/helper-credit-budget.util';
import { AgentType } from '@genfeedai/contracts';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

/**
 * Sub-agent spawn and asset request tools.
 * Extracted from AgentToolExecutorService per #519.
 */
@Traced()
@Injectable()
export class AgentSpawnToolHandler {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly mutationAuthorizationService: AgentToolMutationAuthorizationService,
    @Optional()
    private readonly agentSpawnService?: AgentSpawnService,
  ) {}
  async spawnContentAgent(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (!this.agentSpawnService) {
      return {
        creditsUsed: 0,
        error: 'AgentSpawnService is not available',
        success: false,
      };
    }

    const agentType = params.agentType as AgentType;
    const task = params.task as string;
    const credentialId = params.credentialId as string | undefined;

    if (!agentType || !task) {
      return {
        creditsUsed: 0,
        error: 'agentType and task are required',
        success: false,
      };
    }
    const invalidBudget = this.refuseInvalidBudget(params, ctx);
    if (invalidBudget) return invalidBudget;

    return this.agentSpawnService.spawnSubAgent({
      agentType,
      credentialId,
      parentContext: this.buildParentContext(ctx),
      parentLimits: await this.readParentLimits(ctx),
      requestedCredits: readRequestedHelperCredits(params),
      task,
    });
  }

  async requestAsset(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const targetAgentId = params.targetAgentId as string | undefined;
    const assetType = params.assetType as string | undefined;
    const prompt = params.prompt as string | undefined;
    const specifications = params.specifications as
      | Record<string, unknown>
      | undefined;

    if (!targetAgentId || !assetType || !prompt) {
      return {
        creditsUsed: 0,
        error: 'targetAgentId, assetType, and prompt are required',
        success: false,
      };
    }

    if (!this.agentSpawnService) {
      return {
        creditsUsed: 0,
        error: 'Agent spawn service not available',
        success: false,
      };
    }
    const invalidBudget = this.refuseInvalidBudget(params, ctx);
    if (invalidBudget) return invalidBudget;

    const specsStr = specifications
      ? ` Specifications: ${JSON.stringify(specifications)}`
      : '';
    const task = `Create a ${assetType} asset: ${prompt}.${specsStr}`;

    // Map asset types to agent types for spawning
    const assetTypeToAgentType: Record<string, AgentType> = {
      audio: AgentType.GENERAL,
      image: AgentType.IMAGE_CREATOR,
      text: AgentType.ARTICLE_WRITER,
      video: AgentType.VIDEO_CREATOR,
    };

    const agentType = assetTypeToAgentType[assetType] || AgentType.GENERAL;

    try {
      const result = await this.agentSpawnService.spawnSubAgent({
        agentType,
        parentContext: {
          ...this.buildParentContext(ctx),
          executionId: ctx.runId,
          strategyId: targetAgentId,
        },
        parentLimits: await this.readParentLimits(ctx),
        requestedCredits: readRequestedHelperCredits(params),
        task,
      });

      return {
        ...(result.allocatedCredits !== undefined
          ? { allocatedCredits: result.allocatedCredits }
          : {}),
        creditsUsed: result.creditsUsed,
        data: {
          assetType,
          deliveredBy: targetAgentId,
          result: result.data,
        },
        ...(result.error ? { error: result.error } : {}),
        success: result.success,
      };
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';

      this.loggerService.error(`${this.constructorName} REQUEST_ASSET failed`, {
        error: errorMessage,
        targetAgentId,
      });

      return {
        creditsUsed: 0,
        error: `Asset request failed: ${errorMessage}`,
        success: false,
      };
    }
  }

  private refuseInvalidBudget(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): AgentToolResult | null {
    if (
      ctx.creditBudget === undefined ||
      params.creditBudget === undefined ||
      readRequestedHelperCredits(params) !== undefined
    ) {
      return null;
    }
    return {
      creditsUsed: 0,
      error: 'creditBudget must be a number above 0',
      success: false,
    };
  }

  private buildParentContext(ctx: ToolExecutionContext): AgentChatContext {
    return {
      apiKeyContext: ctx.apiKeyContext,
      generationPriority: ctx.generationPriority,
      initiatingPrincipal: ctx.initiatingPrincipal,
      organizationId: ctx.organizationId,
      scope: ctx.validatedScope,
      userId: ctx.userId,
    };
  }

  private async readParentLimits(
    ctx: ToolExecutionContext,
  ): Promise<SpawnSubAgentParams['parentLimits']> {
    return {
      agentMode:
        await this.mutationAuthorizationService.resolveAgentModeForContext(ctx),
      autonomyMode: ctx.autonomyMode,
      creditBudget: ctx.creditBudget,
      model: ctx.turnModel,
      strategyId: ctx.strategyId,
      isSubAgent: ctx.isSubAgent,
      subAgentAskCount: ctx.subAgentAskCount,
      runId: ctx.runId,
    };
  }
}
