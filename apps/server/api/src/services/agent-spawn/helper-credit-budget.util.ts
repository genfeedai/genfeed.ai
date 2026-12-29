import { MAX_ORCHESTRATED_STRATEGIES_PER_RUN } from '@api/services/agent-campaign/orchestrator.constants';
import type { AgentAutonomyMode } from '@genfeedai/contracts';

/** What a run hands the helper it starts. Server-side only. */
export interface HelperRunLimits {
  /** The mode the run itself is in. */
  autonomyMode: AgentAutonomyMode;
  /** The helper's part of the run's budget; absent when the run has none. */
  budget?: HelperRunBudget;
}

export interface HelperRunBudget {
  creditBudget: number;
  /** The run whose budget this is part of. */
  parentRunId: string;
  /** The agent whose limits both runs count toward. */
  strategyId: string;
}

/**
 * The fixed part of a run's budget its next helper gets: what was asked for, or
 * an even share for each helper the run may still start, never more than is left.
 */
export function resolveHelperCreditBudget(input: {
  askCount: number;
  remainingCredits: number;
  requestedCredits?: number;
}): number {
  const { askCount, remainingCredits, requestedCredits } = input;
  const freePlaces = Math.max(
    1,
    MAX_ORCHESTRATED_STRATEGIES_PER_RUN - askCount,
  );
  return Math.min(
    requestedCredits ?? remainingCredits / freePlaces,
    remainingCredits,
  );
}

/** The part of its budget a tool call asked for; undefined when it named none. */
export function readRequestedHelperCredits(
  parameters: Record<string, unknown>,
): number | undefined {
  const { creditBudget } = parameters;
  return typeof creditBudget === 'number' &&
    Number.isFinite(creditBudget) &&
    creditBudget > 0
    ? creditBudget
    : undefined;
}
