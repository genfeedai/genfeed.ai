import { isTerminalWorkflowExecutionStatus } from '@genfeedai/contracts';
import CollectionList from '@ui/collection/CollectionList';
import { EmptyState } from '@ui/primitives/empty-state';
import { useTranslations } from 'next-intl';
import { useRunOutputs } from '@/features/workflows/hooks/use-run-outputs';
import ExecutionStepRow from '@/features/workflows/pages/executions/ExecutionStepRow';
import type { RunSectionProps } from '@/features/workflows/props/run-inspector.props';
import { sortExecutionSteps } from '@/features/workflows/utils/execution-steps';
import { getPendingApproval } from '@/features/workflows/utils/workflow-run';

/** The steps of a run in order, each with its status and what it made. */
export default function RunStepList({ execution }: RunSectionProps) {
  const translate = useTranslations('pages.automation.workflows.runDetail');
  const steps = sortExecutionSteps(execution.nodeResults ?? []);

  const { ingredients, outputs } = useRunOutputs(execution);
  const pendingApproval = getPendingApproval(execution);

  if (steps.length === 0) {
    return (
      <EmptyState
        title={translate(
          isTerminalWorkflowExecutionStatus(execution.status)
            ? 'noStepsRan'
            : 'noSteps',
        )}
      />
    );
  }

  return (
    <CollectionList>
      {steps.map((step) => (
        <ExecutionStepRow
          accounting={execution.accounting?.nodes.find(
            (node) => node.nodeId === step.nodeId,
          )}
          execution={execution}
          ingredients={ingredients}
          isAwaitingApproval={step.nodeId === pendingApproval?.nodeId}
          key={step.nodeId}
          outputs={outputs ?? []}
          step={step}
        />
      ))}
    </CollectionList>
  );
}
