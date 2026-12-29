import { readRunSpendStrategyId } from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import {
  AGENT_RUNTIME_TURN_SOURCE,
  HELPER_AGENT_TURN_SOURCE,
  PROACTIVE_AGENT_TURN_SOURCE,
} from '@api/collections/workflows/system-workflow-definition';
import type { projectAgentTurnRequest } from '@api/services/agent-orchestrator/utils/agent-turn-request-projection.util';

type ProjectedTurnRequest = ReturnType<typeof projectAgentTurnRequest>;

/** Who the server says started a run that carries a strategy's limits. */
const TRUSTED_STRATEGY_RUN_SOURCES: ReadonlySet<string> = new Set([
  AGENT_RUNTIME_TURN_SOURCE,
  PROACTIVE_AGENT_TURN_SOURCE,
]);

/**
 * Whether the server started this run under the strategy's limits: as one of
 * the strategy's own runs, or as a helper given part of such a run's budget.
 */
export function isTrustedStrategyRun(
  metadata: Record<string, unknown>,
  request: ProjectedTurnRequest,
  {
    strategyId,
    threadStrategyId,
  }: { strategyId: string; threadStrategyId: string | null },
): boolean {
  const isProactive = request.source === 'proactive';
  if (request.agentBrief !== undefined && !isProactive) return false;
  if (
    metadata.source === PROACTIVE_AGENT_TURN_SOURCE &&
    (!isProactive || threadStrategyId !== strategyId)
  ) {
    return false;
  }
  if (metadata.source === HELPER_AGENT_TURN_SOURCE) {
    return (
      request.isSubAgent === true &&
      request.creditBudget !== undefined &&
      !isProactive &&
      readRunSpendStrategyId({ result: { metadata } }) === strategyId
    );
  }
  return (
    TRUSTED_STRATEGY_RUN_SOURCES.has(String(metadata.source)) &&
    metadata.strategyId === strategyId
  );
}

/**
 * Whether the server started this run as a helper that carries its parent's
 * autonomy mode and nothing else. It gets no strategy and no budget.
 */
export function isHelperHeldToModeOnly(
  metadata: Record<string, unknown>,
  request: ProjectedTurnRequest,
): boolean {
  return (
    metadata.source === HELPER_AGENT_TURN_SOURCE &&
    request.isSubAgent === true &&
    request.source !== 'proactive' &&
    request.agentBrief === undefined &&
    request.creditBudget === undefined &&
    request.strategyId === undefined
  );
}
