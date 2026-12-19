import {
  formatEnumLabel,
  isTerminalWorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { formatCreditCost } from '@genfeedai/contracts/constants';
import DateText from '@ui/time/DateText';
import { useTranslations } from 'next-intl';
import RecordFactLine from '@/components/record-detail/RecordFactLine';
import {
  formatExecutionDuration,
  getExecutionCredits,
  getExecutionDurationMs,
  getExecutionStartedAt,
} from '@/features/automation/utils/workflow-execution.helpers';
import type { RunSectionProps } from '@/features/workflows/props/run-inspector.props';
import { getExecutionEtaDisplayState } from '@/features/workflows/utils/eta-display';
import { getPendingApproval } from '@/features/workflows/utils/workflow-run';

/** When a run started, how long it took and what it cost. */
export default function RunFactLine({ execution }: RunSectionProps) {
  const translate = useTranslations('common.automation.workflows.runDetail');
  const isActive = !isTerminalWorkflowExecutionStatus(execution.status);
  // Nothing is being made while the run waits for a person, so there is no
  // step in progress and no time left to estimate.
  const isWorking = isActive && !getPendingApproval(execution);
  const eta = getExecutionEtaDisplayState({
    durationMs: execution.durationMs,
    eta: execution.metadata?.eta,
    status: execution.status,
  });
  const startedAt = getExecutionStartedAt(execution);
  const durationMs = getExecutionDurationMs(execution);
  const credits = getExecutionCredits(execution);
  const cost = credits.value > 0 ? formatCreditCost(credits.value) : undefined;

  return (
    <RecordFactLine
      facts={[
        {
          id: 'started',
          label: translate('started'),
          value: startedAt ? <DateText value={startedAt} /> : undefined,
        },
        {
          id: 'duration',
          label: translate('duration'),
          value:
            !isActive && durationMs
              ? formatExecutionDuration(durationMs)
              : undefined,
        },
        {
          id: 'current-step',
          label: translate('currentStep'),
          value: isWorking ? eta.phaseLabel : undefined,
        },
        {
          id: 'time-left',
          label: translate('timeLeft'),
          value: isWorking ? eta.etaLabel : undefined,
        },
        {
          id: 'trigger',
          label: translate('trigger'),
          value: formatEnumLabel(execution.trigger),
        },
        {
          id: 'credits',
          label: translate('creditsUsed'),
          value: credits.isEstimate ? undefined : cost,
        },
        {
          id: 'estimate',
          label: translate('creditsEstimated'),
          value: credits.isEstimate ? cost : undefined,
        },
      ]}
    />
  );
}
