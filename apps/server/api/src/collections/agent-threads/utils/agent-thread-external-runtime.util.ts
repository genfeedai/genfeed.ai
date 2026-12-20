import {
  AGENT_EXTERNAL_RUNTIME_SESSION_ID_PATTERN,
  isAgentExternalRuntimeKey,
} from '@genfeedai/contracts/constants';
import type {
  IAgentExternalTurnToolCall,
  IAgentThreadExternalRuntime,
} from '@genfeedai/contracts/interfaces';
import { readRecordOrNull } from '@genfeedai/utils/data/extract.util';

/** Key inside `AgentThread.config` that stores the external CLI session. */
export const AGENT_THREAD_EXTERNAL_RUNTIME_CONFIG_KEY = 'externalRuntime';

export function readAgentThreadExternalRuntime(
  config: unknown,
): IAgentThreadExternalRuntime | null {
  const stored = readRecordOrNull(
    readRecordOrNull(config)?.[AGENT_THREAD_EXTERNAL_RUNTIME_CONFIG_KEY],
  );

  if (!stored || !isAgentExternalRuntimeKey(stored.runtimeKey)) {
    return null;
  }

  const sessionId =
    typeof stored.sessionId === 'string' &&
    AGENT_EXTERNAL_RUNTIME_SESSION_ID_PATTERN.test(stored.sessionId)
      ? stored.sessionId
      : null;

  return {
    runtimeKey: stored.runtimeKey,
    sessionId,
    updatedAt:
      typeof stored.updatedAt === 'string'
        ? stored.updatedAt
        : new Date(0).toISOString(),
  };
}

/** Client-renderable tool call (matches the agent UI's `AgentToolCall`). */
export function toExternalToolCallMetadata(
  toolCall: IAgentExternalTurnToolCall,
  index: number,
): Record<string, unknown> {
  return {
    arguments: toolCall.argsSummary ? { summary: toolCall.argsSummary } : {},
    ...(toolCall.error ? { error: toolCall.error } : {}),
    id: `external-${index}-${toolCall.name}`,
    name: toolCall.name,
    ...(toolCall.resultSummary
      ? { resultSummary: toolCall.resultSummary }
      : {}),
    status: toolCall.status,
  };
}
