import {
  AgentFailureReason,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import { failureMessageKey } from '@/features/home/workflow-run-presentation';
import ExecutionFailureNotice from '@/features/workflows/pages/executions/ExecutionFailureNotice';
import type { RunFailureProps } from '@/features/workflows/props/run-inspector.props';
import { getRefusedSettings } from '@/features/workflows/utils/refused-settings';
import { getFailedStepName } from '@/features/workflows/utils/workflow-run';

/** Runs stopped before the reason was kept, or without one, say only that. */
const CANCELLED_KEYS: Partial<Record<AgentFailureReason, string>> = {
  [AgentFailureReason.ACTION_NOT_ALLOWED]: 'cancelledNotAllowed',
  [AgentFailureReason.CANCELLED]: 'cancelledByPerson',
  [AgentFailureReason.TIMEOUT]: 'cancelledNotStarted',
};

/** Why a run stopped early, in plain words. Renders nothing for other runs. */
export default function RunFailure({
  execution,
  isResumable,
}: RunFailureProps) {
  const translate = useTranslations('common');
  const translateRun = useTranslations('pages.automation.workflows.runDetail');

  if (execution.status === WorkflowExecutionStatus.CANCELLED) {
    const reason = execution.failureReason;
    return (
      <InlineMessage>
        {translateRun((reason && CANCELLED_KEYS[reason]) || 'cancelled')}
      </InlineMessage>
    );
  }

  if (execution.status !== WorkflowExecutionStatus.FAILED) {
    return null;
  }

  const refusals = getRefusedSettings(execution.error).map(({ key, setting }) =>
    translateRun(key, { setting }),
  );

  return (
    <ExecutionFailureNotice
      completedSteps={
        (execution.nodeResults ?? []).filter(
          (step) => step.status === WorkflowExecutionStatus.COMPLETED,
        ).length
      }
      isResumable={isResumable}
      message={
        refusals.length > 0
          ? refusals.join(' ')
          : translate(failureMessageKey(execution))
      }
      stepName={getFailedStepName(execution)}
    />
  );
}
