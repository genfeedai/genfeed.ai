import {
  ButtonSize,
  ButtonVariant,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers/automation/workflow-execution.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Progress } from '@ui/primitives/progress';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { WorkflowExecutionCardProps } from '@/features/automation/props/workflow-execution-card.props';

import {
  formatExecutionDuration,
  formatExecutionRelativeTime,
  getExecutionDurationMs,
  getExecutionStatusLabel,
} from '@/features/automation/utils/workflow-execution.helpers';

export default function WorkflowExecutionCard({
  execution,
  onCancel,
}: WorkflowExecutionCardProps) {
  const translate = useTranslations('common.automation.workflowExecutions');
  const translateExecutions = useTranslations(
    'common.automation.workflows.executions',
  );
  const { href } = useOrgUrl();
  const isActive =
    execution.status === WorkflowExecutionStatus.PENDING ||
    execution.status === WorkflowExecutionStatus.RUNNING;

  const durationMs = getExecutionDurationMs(execution);

  return (
    <div className="gen-card flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Badge status={execution.status.toLowerCase()}>
            {getExecutionStatusLabel(execution.status, translate)}
          </Badge>
          <span className="truncate text-sm font-medium">
            {getWorkflowExecutionLabel(
              execution,
              translate('unavailableWorkflow'),
            )}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
          {(execution.creditsUsed ?? 0) > 0 ? (
            <span>
              {execution.creditsUsed} {translate('creditsSuffix')}
            </span>
          ) : null}
          {durationMs ? (
            <span>{formatExecutionDuration(durationMs)}</span>
          ) : null}
          <span>
            {formatExecutionRelativeTime(execution.createdAt, translate)}
          </span>
          <Button asChild size={ButtonSize.XS} variant={ButtonVariant.GHOST}>
            <Link href={href(`${APP_ROUTES.AUTOMATION.RUNS}/${execution.id}`)}>
              {translateExecutions('viewDetails')}
            </Link>
          </Button>
          {isActive && onCancel ? (
            <Button
              onClick={() => onCancel(execution.id)}
              size={ButtonSize.XS}
              variant={ButtonVariant.DESTRUCTIVE}
              withWrapper={false}
            >
              {translate('cancel')}
            </Button>
          ) : null}
        </div>
      </div>

      {isActive ? (
        <Progress
          aria-label={`${execution.progress}%`}
          size="xs"
          tone="info"
          value={execution.progress}
        />
      ) : null}
    </div>
  );
}
