import CollectionList from '@ui/collection/CollectionList';
import { EmptyState } from '@ui/primitives/empty-state';
import { useTranslations } from 'next-intl';
import ExecutionStepRow from '@/features/workflows/pages/executions/ExecutionStepRow';
import type { RunSectionProps } from '@/features/workflows/props/run-inspector.props';
import { sortExecutionSteps } from '@/features/workflows/utils/execution-steps';
import { getPendingApproval } from '@/features/workflows/utils/workflow-run';

/** The steps of a run in order, each with its status, cost and error. */
export default function RunStepList({ execution }: RunSectionProps) {
  const translate = useTranslations('common.automation.workflows.runDetail');
  const steps = sortExecutionSteps(execution.nodeResults ?? []);

  const pendingApproval = getPendingApproval(execution);

  if (steps.length === 0) {
    return <EmptyState title={translate('noSteps')} />;
  }

  return (
    <CollectionList>
      {steps.map((step) => (
        <ExecutionStepRow
          accounting={execution.accounting?.nodes.find(
            (node) => node.nodeId === step.nodeId,
          )}
          isAwaitingApproval={step.nodeId === pendingApproval?.nodeId}
          key={step.nodeId}
          step={step}
        />
      ))}
    </CollectionList>
  );
}
