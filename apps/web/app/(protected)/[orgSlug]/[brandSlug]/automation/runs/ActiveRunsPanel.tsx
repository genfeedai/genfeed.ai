import { Badge } from '@ui/primitives/badge';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import type { ActiveRunsPanelProps } from '@/features/automation/props/active-runs-panel.props';
import WorkflowExecutionCard from './WorkflowExecutionCard';

export default function ActiveRunsPanel({
  executions,
  isHeadingVisible = true,
  onCancel,
}: ActiveRunsPanelProps) {
  const translate = useTranslations('pages.workflows.status');

  if (executions.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      {isHeadingVisible ? (
        <div className="flex items-center gap-2">
          <Badge status="running">{translate('running')}</Badge>
          <Text as="h2" variant="eyebrow" size="sm">
            {translate('activeRuns')}
          </Text>
          <span className="text-xs text-muted-foreground">
            ({executions.length})
          </span>
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        {executions.map((execution) => (
          <WorkflowExecutionCard
            execution={execution}
            key={execution.id}
            onCancel={onCancel}
          />
        ))}
      </div>
    </div>
  );
}
