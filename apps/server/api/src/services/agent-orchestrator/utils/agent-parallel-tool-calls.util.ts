import { agentToolCreditFloor } from '@api/services/agent-orchestrator/constants/agent-credit-costs.constant';
import { normalizeRequestedAgentToolName } from '@api/services/agent-orchestrator/utils/agent-generation-prepare-redirect.util';
import { FIND_TOOLS_TOOL_NAME } from '@api/services/agent-orchestrator/utils/agent-tool-discovery.util';
import type { OpenRouterToolCallResponse } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { createConcurrencyLimit } from '@api/shared/utils/create-concurrency-limit.util';
import {
  type CuratedActionName,
  getToolByName,
  isReadOnlyToolName,
} from '@genfeedai/actions';
import { traced } from '@libs/tracing/traced';

/** Each tool call is a nested workflow run, so a round must not start them all. */
const MAX_PARALLEL_TOOL_CALLS = 5;

export type ToolBatchOutcome<T> =
  | { finishedAt: number; kind: 'settled'; value: T }
  | { kind: 'cancelled' }
  | { error: unknown; kind: 'failed' };

/**
 * Whether a call may overlap with its neighbours: a free read whose catalog
 * entry declares `readOnlyHint`. The read-only name alone is not enough, since
 * it also covers tools that store what they computed (`score_seo`), write the
 * shared dashboard (`render_dashboard`) or end the turn.
 *
 * `find_tools` is answered by the turn itself and loads tools into it, so it
 * keeps its place.
 */
export function isParallelSafeToolCall(
  toolCall: OpenRouterToolCallResponse,
  allowedToolNames: ReadonlySet<CuratedActionName>,
): boolean {
  const toolName = normalizeRequestedAgentToolName(toolCall.function.name);
  return (
    toolName !== FIND_TOOLS_TOOL_NAME &&
    allowedToolNames.has(toolName as CuratedActionName) &&
    isReadOnlyToolName(toolName) &&
    getToolByName(toolName)?.annotations?.readOnlyHint === true &&
    agentToolCreditFloor(toolName, {}) === 0
  );
}

/**
 * Splits a round into steps that run one after the other. Neighbouring
 * parallel-safe calls share a step; every other call is a step of its own, so
 * a write still sees all earlier reads finished and no later read started.
 */
export function groupToolCalls(
  toolCalls: readonly OpenRouterToolCallResponse[],
  allowedToolNames: ReadonlySet<CuratedActionName>,
): OpenRouterToolCallResponse[][] {
  const groups: OpenRouterToolCallResponse[][] = [];
  let openGroup: OpenRouterToolCallResponse[] | undefined;
  for (const toolCall of toolCalls) {
    const isParallelSafe = isParallelSafeToolCall(toolCall, allowedToolNames);
    if (isParallelSafe && openGroup) {
      openGroup.push(toolCall);
      continue;
    }
    const group = [toolCall];
    groups.push(group);
    openGroup = isParallelSafe ? group : undefined;
  }
  return groups;
}

/**
 * Runs a step's calls with bounded concurrency and resolves, in call order,
 * once all of them ended. A run that resolves to `null` was cancelled. After
 * the first cancelled or failed run no waiting one starts; those count as
 * cancelled.
 */
export const settleToolBatch = traced(
  'settleToolBatch',
  async <T>(
    runs: ReadonlyArray<() => Promise<T | null>>,
  ): Promise<ToolBatchOutcome<T>[]> => {
    const limit = createConcurrencyLimit(MAX_PARALLEL_TOOL_CALLS);
    let isStopped = false;
    return await Promise.all(
      runs.map((run) =>
        limit(async (): Promise<ToolBatchOutcome<T>> => {
          if (isStopped) return { kind: 'cancelled' };
          try {
            const value = await run();
            if (value !== null) {
              return { finishedAt: Date.now(), kind: 'settled', value };
            }
            isStopped = true;
            return { kind: 'cancelled' };
          } catch (error: unknown) {
            isStopped = true;
            return { error, kind: 'failed' };
          }
        }),
      ),
    );
  },
);
