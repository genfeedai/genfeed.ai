import type { ActiveRunsPanelProps } from '@/features/automation/props/active-runs-panel.props';
import WorkflowExecutionCard from './WorkflowExecutionCard';

export default function ActiveRunsPanel({
  executions,
  onCancel,
}: ActiveRunsPanelProps) {
  if (executions.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      {executions.map((execution) => (
        <WorkflowExecutionCard
          execution={execution}
          key={execution.id}
          onCancel={onCancel}
        />
      ))}
    </div>
  );
}
