import type { AgentStrategy } from '@services/automation/agent-strategies.service';

/** The limits a member changes on the agent page. */
export type AgentLimitsUpdate = Partial<
  Pick<
    AgentStrategy,
    'dailyCreditBudget' | 'postsPerWeek' | 'runFrequency' | 'weeklyCreditBudget'
  >
>;

export interface AgentLimitsSectionProps {
  agentId: string;
  /** The agent has its own publishing ceiling, draft reserve or daily videos. */
  hasOwnCadence: boolean;
  onSaved: () => Promise<void>;
  strategy: Pick<
    AgentStrategy,
    | 'dailyCreditBudget'
    | 'postsPerWeek'
    | 'publishingCeilingPerWeek'
    | 'readyDraftReserve'
    | 'runFrequency'
    | 'videosPerDay'
    | 'weeklyCreditBudget'
  >;
}

export interface AgentPostsPerWeekRowProps {
  hasOwnCadence: boolean;
  isSaving: boolean;
  onSave: (update: AgentLimitsUpdate) => Promise<boolean>;
  postsPerWeek: number | undefined;
}
