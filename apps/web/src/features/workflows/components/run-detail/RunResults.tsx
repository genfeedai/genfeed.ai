'use client';

import {
  isTerminalWorkflowExecutionStatus,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Skeleton } from '@ui/primitives/skeleton';
import { useTranslations } from 'next-intl';
import RunResultGrid from '@/features/workflows/components/run-detail/RunResultGrid';
import RunTextBlock from '@/features/workflows/components/run-detail/RunTextBlock';
import { useRunOutputs } from '@/features/workflows/hooks/use-run-outputs';
import type { RunSectionProps } from '@/features/workflows/props/run-inspector.props';
import type { ExecutionResult } from '@/features/workflows/services/workflow-api';
import { getRunTexts } from '@/features/workflows/utils/run-content';
import {
  getPendingApproval,
  getStepName,
} from '@/features/workflows/utils/workflow-run';

/** Why there is nothing to show, in the words of the run's own state. */
function getEmptyKey(execution: ExecutionResult): string {
  if (!isTerminalWorkflowExecutionStatus(execution.status)) {
    return getPendingApproval(execution) ? 'emptyWaiting' : 'emptyRunning';
  }
  if (execution.status === WorkflowExecutionStatus.CANCELLED) {
    return 'emptyCancelled';
  }
  return execution.status === WorkflowExecutionStatus.FAILED
    ? 'emptyFailed'
    : 'emptyCompleted';
}

/** What the run made, first and large. */
export default function RunResults({ execution }: RunSectionProps) {
  const translate = useTranslations('pages.automation.workflows.runDetail');
  const { ingredients, isError, isLoadingMedia, outputs } =
    useRunOutputs(execution);
  const texts = getRunTexts(execution);

  return (
    <div className="flex flex-col gap-4">
      {isError ? (
        <InlineMessage tone="error">{translate('outputsFailed')}</InlineMessage>
      ) : outputs === undefined ? (
        <Skeleton className="h-80 w-full" />
      ) : outputs.length > 0 ? (
        <RunResultGrid
          ingredients={ingredients}
          isLoadingMedia={isLoadingMedia}
          outputs={outputs}
        />
      ) : texts.length === 0 ? (
        <Card>
          <p className="text-sm text-muted-foreground">
            {translate(getEmptyKey(execution))}
          </p>
        </Card>
      ) : null}
      {texts.map(({ nodeId, text }) => (
        <Card key={nodeId}>
          <RunTextBlock
            label={getStepName(execution, nodeId) ?? translate('text')}
            text={text}
          />
        </Card>
      ))}
    </div>
  );
}
