import { WORKFLOW_NODE_RESULT_SKIPPED } from '@genfeedai/contracts';
import { formatCreditCost } from '@genfeedai/contracts/constants';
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
import RecordFactLine from '@/components/record-detail/RecordFactLine';
import {
  formatExecutionDuration,
  getExecutionStatusLabel,
} from '@/features/automation/utils/workflow-execution.helpers';
import type { ExecutionStepRowProps } from '@/features/workflows/props/execution-detail.props';
import {
  getElapsedMs,
  getExecutionStepLabel,
} from '@/features/workflows/utils/execution-steps';

export default function ExecutionStepRow({
  accounting,
  step,
}: ExecutionStepRowProps) {
  const translate = useTranslations('common.automation.workflows.runDetail');
  const translateStatus = useTranslations(
    'common.automation.workflowExecutions',
  );
  const { title, typeLabel } = getExecutionStepLabel(step);
  const elapsedMs = getElapsedMs(step.startedAt, step.completedAt);
  const credits = accounting?.knownActualCredits || step.creditsUsed || 0;
  const hasOutput =
    step.output !== undefined &&
    step.output !== null &&
    Object.keys(step.output).length > 0;
  const hasDetails = Boolean(
    step.error || hasOutput || accounting?.model || accounting?.provider,
  );

  return (
    <div className="border-b border-border last:border-b-0">
      <ListRow
        className="border-b-0"
        meta={
          <MetaLine
            items={[
              typeLabel,
              elapsedMs ? formatExecutionDuration(elapsedMs) : null,
              credits > 0
                ? translate('creditAmount', {
                    value: formatCreditCost(credits),
                  })
                : null,
              step.retryCount
                ? translate('retries', { count: step.retryCount })
                : null,
            ]}
          />
        }
        title={title}
        trailing={
          <Badge status={step.status.toLowerCase()}>
            {step.status === WORKFLOW_NODE_RESULT_SKIPPED
              ? translate('statusSkipped')
              : getExecutionStatusLabel(step.status, translateStatus)}
          </Badge>
        }
      />
      {hasDetails ? (
        <Collapsible className="px-4 pb-4">
          <CollapsibleTrigger
            aria-label={`${translate('stepDetails')}: ${title}`}
            className="w-fit py-0 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            {translate('stepDetails')}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="space-y-3 pt-3">
              <RecordFactLine
                facts={[
                  {
                    id: 'model',
                    label: translate('model'),
                    value: accounting?.model,
                  },
                  {
                    id: 'provider',
                    label: translate('provider'),
                    value: accounting?.provider,
                  },
                ]}
              />
              {step.error ? (
                <div className="space-y-1">
                  <p className="text-sm text-foreground">
                    {translate('error')}
                  </p>
                  <Pre size="md">{step.error}</Pre>
                </div>
              ) : null}
              {hasOutput ? (
                <div className="space-y-1">
                  <p className="text-sm text-foreground">
                    {translate('output')}
                  </p>
                  <Pre size="md">{JSON.stringify(step.output, null, 2)}</Pre>
                </div>
              ) : null}
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  );
}
