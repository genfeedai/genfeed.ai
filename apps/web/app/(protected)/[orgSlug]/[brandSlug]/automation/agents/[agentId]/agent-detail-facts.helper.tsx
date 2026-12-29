import type { RecordFact } from '@genfeedai/props/ui/record-detail/record-fact-line.props';
import type { AgentStrategy } from '@services/automation/agent-strategies.service';
import DateText from '@ui/time/DateText';
import { getLimitPercentUsed } from '@/features/agents/limit-share.helper';
import type {
  AgentDetailFactLabels,
  AgentDetailFactValues,
} from '@/features/automation/props/agent-detail-fact-labels.props';

/**
 * The agent's own known facts for the record detail fact line (#5483).
 * Consecutive failures deliberately stay out of this line — a non-zero count
 * already surfaces in the Needs You block, so repeating it here would say the
 * same thing twice. `values`/`labels` are resolved by the
 * caller through next-intl.
 */
export function buildAgentDetailFacts(
  strategy: AgentStrategy,
  values: AgentDetailFactValues,
  labels: AgentDetailFactLabels,
): RecordFact[] {
  return [
    { id: 'status', label: labels.status, value: values.status },
    { id: 'type', label: labels.type, value: values.type },
    { id: 'brand', label: labels.brand, value: strategy.brand?.label },
    { id: 'autonomy', label: labels.autonomy, value: values.autonomy },
    {
      id: 'dailyLimit',
      label: labels.dailyLimit,
      value: `${getLimitPercentUsed(strategy.creditsUsedToday, strategy.dailyCreditBudget)}%`,
    },
    {
      id: 'nextRun',
      label: labels.nextRun,
      value: strategy.nextRunAt ? (
        <DateText value={strategy.nextRunAt} />
      ) : undefined,
    },
    {
      id: 'lastRun',
      label: labels.lastRun,
      value: strategy.lastRunAt ? (
        <DateText value={strategy.lastRunAt} />
      ) : undefined,
    },
  ];
}
