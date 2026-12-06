import { createContext, useContext } from 'react';

interface AgentGenerationReviewDockValue {
  /** The review that waits on the prompt bar, or null when none does. */
  activeActionId: string | null;
  /** The slot above the prompt bar the review renders into. */
  dockElement: HTMLElement | null;
}

const NO_DOCK: AgentGenerationReviewDockValue = {
  activeActionId: null,
  dockElement: null,
};

export const AgentGenerationReviewDockContext =
  createContext<AgentGenerationReviewDockValue>(NO_DOCK);

export function useAgentGenerationReviewDock(): AgentGenerationReviewDockValue {
  return useContext(AgentGenerationReviewDockContext);
}
