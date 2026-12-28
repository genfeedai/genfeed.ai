import type { AgentStrategy } from '@services/automation/agent-strategies.service';

export interface AgentLimitsSectionProps {
  /** The agent has its own publishing ceiling, draft reserve or daily videos. */
  hasOwnCadence: boolean;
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
