import { AgentThreadMode } from '@genfeedai/contracts';

/** Key inside `AgentThread.config` set on a thread another agent started. */
export const AGENT_THREAD_SUB_AGENT_CONFIG_KEY = 'isSubAgent';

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
