import type { AgentStrategy } from '@services/automation/agent-strategies.service';

/** The daily video plan a member sets on the agent page. */
export type AgentDailyVideoPlan = Pick<
  AgentStrategy,
  'dailyCreditBudget' | 'videoPreset' | 'videosPerDay'
>;

export interface AgentDailyVideoBudgetCardProps {
  agentId: string;
  onSaved: () => Promise<void>;
  strategy: AgentDailyVideoPlan;
}
