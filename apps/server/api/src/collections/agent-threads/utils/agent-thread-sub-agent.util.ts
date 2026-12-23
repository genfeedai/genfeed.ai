import { AgentAutonomyMode, AgentThreadMode } from '@genfeedai/contracts';

/**
 * The mode that allows less. Manual confirms every spend, Plan confirms the
 * plan once and then runs it, Auto runs.
 */
export function stricterThreadMode(
  parentMode: `${AgentThreadMode}` | undefined,
  requestedMode: AgentThreadMode,
): AgentThreadMode {
  const modes = [parentMode, requestedMode];
  if (modes.includes(AgentThreadMode.MANUAL)) {
    return AgentThreadMode.MANUAL;
  }
  return modes.includes(AgentThreadMode.PLAN)
    ? AgentThreadMode.PLAN
    : requestedMode;
}

/** Supervised drafts wait for review; only two auto-publishing modes publish. */
export function stricterAutonomyMode(
  parentMode: AgentAutonomyMode,
  ownMode: AgentAutonomyMode,
): AgentAutonomyMode {
  return parentMode === AgentAutonomyMode.SUPERVISED ? parentMode : ownMode;
}
