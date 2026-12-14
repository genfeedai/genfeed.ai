import type {
  AgentChatContext,
  AgentChatRequest,
  ToolCallSummary,
} from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import type {
  AgentToolRoundState,
  AgentToolRoundStrategy,
  ExecuteToolRoundParams,
} from '@api/services/agent-orchestrator/interfaces/agent-turn-round-runner.interface';
import type { CuratedActionName } from '@genfeedai/actions';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

const MAX_PREVIEWED_TOOLS = 15;

function buildUnknownToolError(
  toolName: string,
  allowedTools: ReadonlySet<CuratedActionName>,
): string {
  const knownTools = Array.from(allowedTools).sort();
  const preview = knownTools.slice(0, MAX_PREVIEWED_TOOLS).join(', ');
  const suffix = knownTools.length > MAX_PREVIEWED_TOOLS ? ', ...' : '';

  return `Unknown tool requested by model: ${toolName}. Available tools: ${preview}${suffix}`;
}

/**
 * Records a call to a tool the turn does not have: the failed summary on the
 * turn, the `unknown` completion event, and the tool message that lists the
 * available tools to the model. Nothing ran.
 */
export const recordUnknownToolFailure = traced(
  'recordUnknownToolFailure',
  async (input: {
    allowedToolNames: ReadonlySet<CuratedActionName>;
    context: AgentChatContext;
    logContext: string;
    loggerService: LoggerService;
    messages: ExecuteToolRoundParams['messages'];
    model: string;
    rawRequestedToolName: string;
    requestedToolName: CuratedActionName;
    source: AgentChatRequest['source'];
    startTime: number;
    state: AgentToolRoundState;
    strategy: AgentToolRoundStrategy;
    threadId: string;
    toolCallId: string;
    toolParams: Record<string, unknown>;
  }): Promise<void> => {
    const unknownToolError = buildUnknownToolError(
      input.rawRequestedToolName,
      input.allowedToolNames,
    );
    const durationMs = Date.now() - input.startTime;
    const summary: ToolCallSummary = {
      creditsUsed: 0,
      durationMs,
      error: unknownToolError,
      status: 'failed',
      toolName: input.requestedToolName,
    };

    input.loggerService.warn(unknownToolError, {
      allowedToolsCount: input.allowedToolNames.size,
      constructor: input.logContext,
      model: input.model,
      organizationId: input.context.organizationId,
      source: input.source ?? 'agent',
      threadId: input.threadId,
      toolName: input.requestedToolName,
      userId: input.context.userId,
    });

    input.state.toolCalls.push(summary);

    if (input.strategy.onToolCompleted) {
      await input.strategy.onToolCompleted({
        durationMs,
        kind: 'unknown',
        parameters: input.toolParams,
        requestedToolName: input.requestedToolName,
        summary,
        toolCallId: input.toolCallId,
        toolName: input.requestedToolName,
      });
    }

    input.messages.push({
      content: JSON.stringify({
        availableTools: Array.from(input.allowedToolNames),
        error: unknownToolError,
        success: false,
      }),
      role: 'tool' as const,
      tool_call_id: input.toolCallId,
    });
  },
);
