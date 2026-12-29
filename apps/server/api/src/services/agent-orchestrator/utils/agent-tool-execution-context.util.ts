import type { ExecuteToolRoundParams } from '@api/services/agent-orchestrator/interfaces/agent-turn-round-runner.interface';
import type { PreparedAgentToolCall } from '@api/services/agent-orchestrator/tools/agent-tool-confirmation.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { hasBestQualityIntent } from '@api/services/agent-orchestrator/tools/agent-video-priority.util';
import { hasGenerationHoldIntent } from '@api/services/agent-orchestrator/utils/agent-generation-hold-intent.util';

/** The tools that start another agent. */
const SUB_AGENT_TOOL_NAMES: ReadonlySet<string> = new Set([
  'request_asset',
  'spawn_content_agent',
]);

export function isSubAgentTool(toolName: string): boolean {
  return SUB_AGENT_TOOL_NAMES.has(toolName);
}

/** What one tool call of a round may know about its turn. */
export function buildToolExecutionContext(
  params: ExecuteToolRoundParams,
  confirmationContext: PreparedAgentToolCall['confirmationContext'],
  currentOperatorMessage: string | null,
): ToolExecutionContext {
  const {
    attachmentUrls,
    context,
    generationPriority,
    policy,
    thinkingModel,
    threadId,
  } = params;
  return {
    isProactive: params.source === 'proactive',
    ...(context.agentBrief ? { agentBrief: context.agentBrief } : {}),
    apiKeyContext: context.apiKeyContext,
    initiatingPrincipal: context.initiatingPrincipal,
    attachmentUrls,
    autonomyMode: context.autonomyMode ?? policy.autonomyMode,
    ...(context.creditBudget !== undefined
      ? {
          creditBudget: Math.max(
            0,
            context.creditBudget -
              params.state.totalCreditsUsed -
              params.state.allocatedCredits,
          ),
          turnModel: params.model,
        }
      : {}),
    ...(context.isSubAgent ? { isSubAgent: true } : {}),
    subAgentAskCount: params.state.toolCalls.filter((call) =>
      isSubAgentTool(call.toolName),
    ).length,
    brandId: policy.brandId,
    creditGovernance: policy.creditGovernance,
    generationModelOverride: policy.generationModelOverride,
    generationMode: context.generationMode,
    generationEntry: context.generationEntry,
    generationPriority,
    generationSettings: context.generationSettings,
    knowledgeSelection: context.knowledgeSelection,
    ...(context.requestedSkillSlugs?.length
      ? { requestedSkillSlugs: context.requestedSkillSlugs }
      : {}),
    organizationId: context.organizationId,
    platform: policy.platform,
    qualityTier: policy.qualityTier,
    reviewModelOverride: policy.reviewModelOverride,
    runId: context.executionId,
    hostSupportsApproval: context.hostSupportsApproval ?? true,
    ...(confirmationContext ?? {}),
    ...(hasGenerationHoldIntent(currentOperatorMessage)
      ? { isGenerationReviewRequested: true }
      : {}),
    ...(hasBestQualityIntent(currentOperatorMessage)
      ? { isBestQualityRequested: true }
      : {}),
    strategyId: context.strategyId,
    thinkingModel,
    threadId,
    userId: context.userId,
    validatedScope: policy.scope,
  };
}
