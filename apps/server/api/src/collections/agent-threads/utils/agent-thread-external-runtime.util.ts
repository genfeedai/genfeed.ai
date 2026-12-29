import { createHash } from 'node:crypto';
import {
  AGENT_EXTERNAL_RUNTIME_SESSION_ID_PATTERN,
  isAgentExternalRuntimeKey,
} from '@genfeedai/contracts/constants';
import type {
  IAgentExternalTurnInput,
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
    ...(typeof stored.deviceId === 'string'
      ? { deviceId: stored.deviceId }
      : {}),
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

/**
 * One stable message id per thread, turn and role, so a turn sent again after
 * a lost response finds its rows instead of adding them twice. The thread is
 * part of the id because the turn id is made by the client.
 */
export function buildExternalTurnMessageId(
  threadId: string,
  turnId: string,
  role: 'assistant' | 'user',
): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([threadId, turnId, role]))
    .digest('hex');
  return `local-turn-${digest.slice(0, 40)}`;
}

/**
 * The reply to store. A turn that did not complete says so in the text, so
 * every client and the next model can tell a partial reply from a whole one.
 */
export function buildExternalTurnReply(
  input: Pick<IAgentExternalTurnInput, 'assistantMessage' | 'outcome'>,
): string {
  if (input.outcome !== 'failed' && input.outcome !== 'stopped') {
    return input.assistantMessage;
  }
  const note =
    input.outcome === 'stopped'
      ? '_Stopped before it finished._'
      : '_The local agent failed before it finished._';
  return input.assistantMessage.trim()
    ? `${input.assistantMessage}\n\n${note}`
    : note;
}
