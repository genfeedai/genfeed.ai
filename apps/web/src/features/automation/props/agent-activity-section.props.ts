import type {
  IAgentStrategyRunHistoryItem,
  IWorkflowExecution,
} from '@genfeedai/contracts/interfaces';

export interface AgentActivitySectionProps {
  agentId: string;
  hasOlderExecutions?: boolean;
  runHistory: IAgentStrategyRunHistoryItem[];
  executions: IWorkflowExecution[];
  isExecutionsLoading: boolean;
  isExecutionsError: boolean;
}
