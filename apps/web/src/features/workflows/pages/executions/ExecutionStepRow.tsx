import { WORKFLOW_NODE_RESULT_SKIPPED } from '@genfeedai/contracts';
import { Pre } from '@genfeedai/ui';
import { ListRow } from '@ui/lists/list-row/ListRow';
import { Badge } from '@ui/primitives/badge';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { MetaLine } from '@ui/typography/meta-line';
import { useTranslations } from 'next-intl';
import { formatExecutionDuration } from '@/features/automation/utils/workflow-execution.helpers';
import RunStepResult from '@/features/workflows/components/run-detail/RunStepResult';
import RunStatusBadge from '@/features/workflows/components/run-inspector/RunStatusBadge';
import type { ExecutionStepRowProps } from '@/features/workflows/props/execution-detail.props';
import {
  getElapsedMs,
  getExecutionStepLabel,
} from '@/features/workflows/utils/execution-steps';
import { isFinishedAfterRun } from '@/features/workflows/utils/run-content';

/** One step: what it did, its result in the open, and the raw data on demand. */
export default function ExecutionStepRow({
  accounting,
  execution,
  ingredients,
  isAwaitingApproval,
  outputs,
  step,
}: ExecutionStepRowProps) {
  const translate = useTranslations('pages.automation.workflows.runDetail');
  const { title, typeLabel } = getExecutionStepLabel(step);
  // The wait for a late answer is not work time, so it is not shown as such.
  const elapsedMs = isFinishedAfterRun(step, execution)
    ? undefined
    : getElapsedMs(step.startedAt, step.completedAt);
  const hasOutput =
    step.output !== undefined &&
    step.output !== null &&
    Object.keys(step.output).length > 0;

  return (
    <div className="border-b border-border last:border-b-0">
      <ListRow
        className="border-b-0"
        meta={
          <MetaLine
            items={[
              typeLabel,
              accounting?.model,
              accounting?.provider,
              elapsedMs ? formatExecutionDuration(elapsedMs) : null,
              step.retryCount
                ? translate('retries', { count: step.retryCount })
                : null,
            ]}
          />
        }
        title={title}
        trailing={
          step.status === WORKFLOW_NODE_RESULT_SKIPPED ? (
            <Badge status={step.status.toLowerCase()}>
              {translate('statusSkipped')}
            </Badge>
          ) : (
            <RunStatusBadge
              isAwaitingApproval={isAwaitingApproval}
              status={step.status}
            />
          )
        }
      />
      <div className="px-4 pb-4 empty:hidden">
        <RunStepResult
          execution={execution}
          ingredients={ingredients}
          outputs={outputs}
          step={step}
        />
      </div>
      {hasOutput ? (
        <Collapsible className="px-4 pb-4">
          <CollapsibleTrigger
            aria-label={`${translate('stepDetails')}: ${title}`}
            className="w-fit py-0 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            {translate('stepDetails')}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <Pre className="mt-3" size="md">
              {JSON.stringify(step.output, null, 2)}
            </Pre>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  );
}
