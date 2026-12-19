import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';
import { getExecutionStatusLabel } from '@/features/automation/utils/workflow-execution.helpers';
import type { RunStatusBadgeProps } from '@/features/workflows/props/run-inspector.props';

/** Status of a run or one of its steps. Waiting for a person is not running. */
export default function RunStatusBadge({
  isAwaitingApproval,
  status,
}: RunStatusBadgeProps) {
  const translate = useTranslations('common.automation.workflowExecutions');

  if (isAwaitingApproval) {
    return (
      <Badge status="pending_approval">
        {translate('statusAwaitingApproval')}
      </Badge>
    );
  }

  return (
    <Badge status={status.toLowerCase()}>
      {getExecutionStatusLabel(status, translate)}
    </Badge>
  );
}
