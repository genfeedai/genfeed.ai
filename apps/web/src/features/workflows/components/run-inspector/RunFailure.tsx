import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { useTranslations } from 'next-intl';
import { failureMessageKey } from '@/features/home/workflow-run-presentation';
import ExecutionFailureNotice from '@/features/workflows/pages/executions/ExecutionFailureNotice';
import type { RunFailureProps } from '@/features/workflows/props/run-inspector.props';
import { getFailedStepName } from '@/features/workflows/utils/workflow-run';

/** Why a failed run stopped, in plain words. Renders nothing for other runs. */
export default function RunFailure({
  execution,
  isResumable,
}: RunFailureProps) {
  const translate = useTranslations('common');

  if (execution.status !== WorkflowExecutionStatus.FAILED) {
    return null;
  }

  return (
    <ExecutionFailureNotice
      completedSteps={
        (execution.nodeResults ?? []).filter(
          (step) => step.status === WorkflowExecutionStatus.COMPLETED,
        ).length
      }
      isResumable={isResumable}
      message={translate(failureMessageKey(execution))}
      stepName={getFailedStepName(execution)}
    />
  );
}
