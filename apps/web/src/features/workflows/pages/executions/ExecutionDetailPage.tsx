'use client';

import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers/automation/workflow-execution.helper';
import type { CollectionOverflowAction } from '@genfeedai/props/ui/collection/collection.props';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import CollectionSection from '@ui/collection/CollectionSection';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import { useTranslations } from 'next-intl';
import RunInputs from '@/features/workflows/components/run-detail/RunInputs';
import RunResults from '@/features/workflows/components/run-detail/RunResults';
import RunApproval from '@/features/workflows/components/run-inspector/RunApproval';
import RunFactLine from '@/features/workflows/components/run-inspector/RunFactLine';
import RunFailure from '@/features/workflows/components/run-inspector/RunFailure';
import RunStatusBadge from '@/features/workflows/components/run-inspector/RunStatusBadge';
import RunStepList from '@/features/workflows/components/run-inspector/RunStepList';
import { useWorkflowRun } from '@/features/workflows/hooks/use-workflow-run';
import type {
  ExecutionDetailFrameProps,
  ExecutionDetailPageProps,
} from '@/features/workflows/props/execution-detail.props';
import { getPendingApproval } from '@/features/workflows/utils/workflow-run';

function ExecutionDetailFrame({
  children,
  controls,
  label,
}: ExecutionDetailFrameProps) {
  return (
    <Container label={label} right={controls} moduleChrome>
      {children}
    </Container>
  );
}

/** One workflow run: what it made, what went in, and what each step did. */
export default function ExecutionDetailPage({
  executionId: runId,
}: ExecutionDetailPageProps) {
  const translate = useTranslations('pages.automation.workflows.runDetail');
  const translateStatus = useTranslations(
    'pages.automation.workflowExecutions',
  );
  const { actions, busyAction, error, execution, isLoading } =
    useWorkflowRun(runId);
  const label = execution
    ? getWorkflowExecutionLabel(
        execution,
        translateStatus('unavailableWorkflow'),
      )
    : undefined;
  useRegisterBreadcrumbLeaf(runId, label);

  if (isLoading) {
    return (
      <ExecutionDetailFrame>
        <div
          aria-label={translate('loading')}
          className="space-y-6"
          role="status"
        >
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-48 w-full" />
        </div>
      </ExecutionDetailFrame>
    );
  }

  if (!execution) {
    return (
      <ExecutionDetailFrame>
        <EmptyState
          description={
            error
              ? getJsonApiErrorMessage(error, translate('failedToLoad'))
              : translate('notFoundDescription')
          }
          title={error ? translate('failedToLoad') : translate('notFound')}
        />
      </ExecutionDetailFrame>
    );
  }

  const { cancel, download, openWorkflow, resume, runAgain } = actions;
  const primaryAction = resume ?? cancel ?? runAgain;
  const overflow = [openWorkflow, runAgain, cancel, download].filter(
    (action): action is CollectionOverflowAction =>
      action !== undefined && action !== primaryAction,
  );
  const primary = primaryAction ? (
    <Button
      icon={primaryAction.icon}
      isLoading={busyAction !== null}
      label={primaryAction.label}
      onClick={primaryAction.onSelect}
      size={ButtonSize.SM}
      variant={resume ? ButtonVariant.DEFAULT : ButtonVariant.SECONDARY}
      withWrapper={false}
    />
  ) : null;

  return (
    <ExecutionDetailFrame
      controls={
        <SubbarControls
          primaryAction={
            <div className="flex items-center gap-2">
              <RunStatusBadge
                isAwaitingApproval={getPendingApproval(execution) !== null}
                status={execution.status}
              />
              <CollectionItemActions overflow={overflow} primary={primary} />
            </div>
          }
        />
      }
      label={label}
    >
      <div className="space-y-6">
        <RunApproval execution={execution} />

        <RunFailure execution={execution} isResumable={Boolean(resume)} />

        <RunFactLine
          execution={execution}
          workflowLink={
            openWorkflow?.href
              ? { href: openWorkflow.href, label: label ?? openWorkflow.label }
              : undefined
          }
        />

        <CollectionSection title={translate('outputs')}>
          <RunResults execution={execution} />
        </CollectionSection>

        <RunInputs execution={execution} />

        <CollectionSection title={translate('steps')}>
          <RunStepList execution={execution} />
        </CollectionSection>
      </div>
    </ExecutionDetailFrame>
  );
}
