'use client';

import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers/automation/workflow-execution.helper';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import CollectionSection from '@ui/collection/CollectionSection';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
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

/** One workflow run: what happened, what it cost, and what to do next. */
export default function ExecutionDetailPage({
  executionId: runId,
}: ExecutionDetailPageProps) {
  const translate = useTranslations('common.automation.workflows.runDetail');
  const translateStatus = useTranslations(
    'common.automation.workflowExecutions',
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
  const overflow = [
    resume ? openWorkflow : undefined,
    cancel,
    runAgain,
    download,
  ].filter((action) => action !== undefined);

  let primary = null;
  if (resume) {
    primary = (
      <Button
        icon={resume.icon}
        isLoading={busyAction === 'resume'}
        label={resume.label}
        onClick={resume.onSelect}
        size={ButtonSize.SM}
        variant={ButtonVariant.DEFAULT}
        withWrapper={false}
      />
    );
  } else if (openWorkflow?.href) {
    primary = (
      <Button
        asChild
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
        withWrapper={false}
      >
        <Link href={openWorkflow.href}>{openWorkflow.label}</Link>
      </Button>
    );
  }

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

        <RunFactLine execution={execution} />

        <CollectionSection title={translate('steps')}>
          <RunStepList execution={execution} />
        </CollectionSection>
      </div>
    </ExecutionDetailFrame>
  );
}
