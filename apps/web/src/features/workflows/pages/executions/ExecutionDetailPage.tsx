'use client';

import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import {
  ButtonSize,
  ButtonVariant,
  formatEnumLabel,
  isTerminalWorkflowExecutionStatus,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { APP_ROUTES, formatCreditCost } from '@genfeedai/contracts/constants';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers/automation/workflow-execution.helper';
import type { CollectionOverflowAction } from '@genfeedai/props/ui/collection/collection.props';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import {
  getJsonApiErrorMember,
  getJsonApiErrorMessage,
} from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import CollectionList from '@ui/collection/CollectionList';
import CollectionSection from '@ui/collection/CollectionSection';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import DateText from '@ui/time/DateText';
import { ArrowLeft, Download, Play, Workflow } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import RecordFactLine from '@/components/record-detail/RecordFactLine';
import {
  formatExecutionDuration,
  getExecutionCredits,
  getExecutionStatusLabel,
} from '@/features/automation/utils/workflow-execution.helpers';
import type {
  ExecutionDetailFrameProps,
  ExecutionDetailPageProps,
} from '@/features/workflows/props/execution-detail.props';
import type { ExecutionResult } from '@/features/workflows/services/workflow-api';
import { createWorkflowApiService } from '@/features/workflows/services/workflow-api';
import { getExecutionEtaDisplayState } from '@/features/workflows/utils/eta-display';
import {
  getElapsedMs,
  getExecutionStepLabel,
  getStepIdLabel,
  sortExecutionSteps,
} from '@/features/workflows/utils/execution-steps';
import ExecutionFailureNotice from './ExecutionFailureNotice';
import ExecutionStepRow from './ExecutionStepRow';

const ACTIVE_RUN_REFRESH_MS = 5_000;

function ExecutionDetailFrame({
  children,
  controls,
  label,
}: ExecutionDetailFrameProps) {
  const translate = useTranslations('common.automation.workflows.runDetail');
  const { href } = useOrgUrl();

  return (
    <Container
      label={label}
      left={
        <Button
          asChild
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          <Link href={href(APP_ROUTES.AUTOMATION.RUNS)}>
            <ArrowLeft aria-hidden="true" className="size-4" />
            {translate('backToRuns')}
          </Link>
        </Button>
      }
      right={controls}
      moduleChrome
    >
      {children}
    </Container>
  );
}

function getFailedStepName(execution: ExecutionResult): string | null {
  const { failedNodeId } = execution;
  if (!failedNodeId) {
    return null;
  }
  const failedStep = execution.nodeResults.find(
    (step) => step.nodeId === failedNodeId,
  );
  return failedStep
    ? getExecutionStepLabel(failedStep).title
    : getStepIdLabel(failedNodeId);
}

function downloadExecution(execution: ExecutionResult): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(execution, null, 2)], {
      type: 'application/json',
    }),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `run-${execution.id}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** One workflow run: what happened, what it cost, and what to do next. */
export default function ExecutionDetailPage({
  executionId: runId,
}: ExecutionDetailPageProps) {
  const translate = useTranslations('common.automation.workflows.runDetail');
  const translateStatus = useTranslations(
    'common.automation.workflowExecutions',
  );
  const { href } = useOrgUrl();
  const getService = useAuthedService(createWorkflowApiService);
  const [isResuming, setIsResuming] = useState(false);

  // Cached per run: coming back to a run paints it at once while it refreshes.
  // A 404 resolves to null (the not-found state), not an error.
  const executionQuery = useAuthedQuery({
    enabled: Boolean(runId),
    queryFn: async (service): Promise<ExecutionResult | null> => {
      try {
        return await service.getExecution(runId);
      } catch (err) {
        if (getJsonApiErrorMember(err)?.status === 404) {
          return null;
        }
        logger.error('Failed to load execution details', { err, runId });
        throw err;
      }
    },
    queryKey: ['workflow-execution', runId],
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      const isActive =
        status !== undefined && !isTerminalWorkflowExecutionStatus(status);
      return isResuming || isActive ? ACTIVE_RUN_REFRESH_MS : false;
    },
    service: createWorkflowApiService,
  });
  const execution = executionQuery.data ?? null;
  const label = execution
    ? getWorkflowExecutionLabel(
        execution,
        translateStatus('unavailableWorkflow'),
      )
    : undefined;
  useRegisterBreadcrumbLeaf(runId, label);

  if (runId && executionQuery.isPending) {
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
            executionQuery.isError
              ? getJsonApiErrorMessage(
                  executionQuery.error,
                  translate('failedToLoad'),
                )
              : translate('notFoundDescription')
          }
          title={
            executionQuery.isError
              ? translate('failedToLoad')
              : translate('notFound')
          }
        />
      </ExecutionDetailFrame>
    );
  }

  const isSystemAction = execution.metadata?.isSystemAction === true;
  const isFailed = execution.status === WorkflowExecutionStatus.FAILED;
  const isResumable =
    isFailed && !isSystemAction && Boolean(execution.failedNodeId);
  const workflowHref = isSystemAction
    ? null
    : href(
        `${APP_ROUTES.AUTOMATION.WORKFLOWS}/${execution.workflowId}?execution=${execution.id}`,
      );

  const handleResume = async (): Promise<void> => {
    setIsResuming(true);
    try {
      const service = await getService();
      await service.resumeExecution(execution.workflowId, execution.id);
    } catch (err) {
      NotificationsService.getInstance().error(
        getJsonApiErrorMessage(err, translate('resumeFailed')),
      );
    } finally {
      await executionQuery.refetch();
      setIsResuming(false);
    }
  };

  const downloadAction: CollectionOverflowAction = {
    icon: <Download aria-hidden="true" className="size-4" />,
    id: 'download',
    label: translate('downloadJson'),
    onSelect: () => downloadExecution(execution),
  };
  const overflow: CollectionOverflowAction[] =
    isResumable && workflowHref
      ? [
          {
            href: workflowHref,
            icon: <Workflow aria-hidden="true" className="size-4" />,
            id: 'workflow',
            label: translate('viewWorkflow'),
          },
          downloadAction,
        ]
      : [downloadAction];

  let primary = null;
  if (isResumable) {
    primary = (
      <Button
        icon={<Play aria-hidden="true" className="size-4" />}
        isLoading={isResuming}
        label={translate('resume')}
        onClick={() => void handleResume()}
        size={ButtonSize.SM}
        variant={ButtonVariant.DEFAULT}
        withWrapper={false}
      />
    );
  } else if (workflowHref) {
    primary = (
      <Button
        asChild
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
        withWrapper={false}
      >
        <Link href={workflowHref}>{translate('viewWorkflow')}</Link>
      </Button>
    );
  }

  const steps = sortExecutionSteps(execution.nodeResults ?? []);
  const completedSteps = steps.filter(
    (step) => step.status === WorkflowExecutionStatus.COMPLETED,
  ).length;
  const isActive = !isTerminalWorkflowExecutionStatus(execution.status);
  const eta = getExecutionEtaDisplayState({
    durationMs: execution.durationMs,
    eta: execution.metadata?.eta,
    status: execution.status,
  });
  const durationMs =
    execution.durationMs ||
    getElapsedMs(execution.startedAt, execution.completedAt);
  const credits = getExecutionCredits(execution);
  const estimatedCredits = execution.accounting?.estimatedCredits;

  return (
    <ExecutionDetailFrame
      controls={
        <SubbarControls
          primaryAction={
            <div className="flex items-center gap-2">
              <Badge status={execution.status.toLowerCase()}>
                {getExecutionStatusLabel(execution.status, translateStatus)}
              </Badge>
              <CollectionItemActions overflow={overflow} primary={primary} />
            </div>
          }
        />
      }
      label={label}
    >
      <div className="space-y-6">
        {isFailed ? (
          <ExecutionFailureNotice
            completedSteps={completedSteps}
            error={execution.error}
            isResumable={isResumable}
            stepName={getFailedStepName(execution)}
          />
        ) : null}

        <RecordFactLine
          facts={[
            {
              id: 'started',
              label: translate('started'),
              value: execution.startedAt ? (
                <DateText value={execution.startedAt} />
              ) : undefined,
            },
            {
              id: 'duration',
              label: translate('duration'),
              value:
                !isActive && durationMs
                  ? formatExecutionDuration(durationMs)
                  : undefined,
            },
            {
              id: 'current-step',
              label: translate('currentStep'),
              value: isActive ? eta.phaseLabel : undefined,
            },
            {
              id: 'time-left',
              label: translate('timeLeft'),
              value: eta.etaLabel,
            },
            {
              id: 'trigger',
              label: translate('trigger'),
              value: formatEnumLabel(execution.trigger),
            },
            {
              id: 'credits',
              label: translate('creditsUsed'),
              value:
                !credits.isEstimate && credits.value > 0
                  ? formatCreditCost(credits.value)
                  : undefined,
            },
            {
              id: 'estimate',
              label: translate('creditsEstimated'),
              value: estimatedCredits
                ? formatCreditCost(estimatedCredits)
                : undefined,
            },
          ]}
        />

        <CollectionSection title={translate('steps')}>
          {steps.length === 0 ? (
            <EmptyState title={translate('noSteps')} />
          ) : (
            <CollectionList>
              {steps.map((step) => (
                <ExecutionStepRow
                  accounting={execution.accounting?.nodes.find(
                    (node) => node.nodeId === step.nodeId,
                  )}
                  key={step.nodeId}
                  step={step}
                />
              ))}
            </CollectionList>
          )}
        </CollectionSection>
      </div>
    </ExecutionDetailFrame>
  );
}
