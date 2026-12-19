'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  formatEnumLabel,
} from '@genfeedai/contracts';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  RecordInspector,
  RecordInspectorHeader,
  RecordInspectorTabs,
} from '@/components/record-detail/RecordInspector';
import RunApproval from '@/features/workflows/components/run-inspector/RunApproval';
import RunFactLine from '@/features/workflows/components/run-inspector/RunFactLine';
import RunFailure from '@/features/workflows/components/run-inspector/RunFailure';
import RunOutputs from '@/features/workflows/components/run-inspector/RunOutputs';
import RunStatusBadge from '@/features/workflows/components/run-inspector/RunStatusBadge';
import RunStepList from '@/features/workflows/components/run-inspector/RunStepList';
import { useWorkflowRun } from '@/features/workflows/hooks/use-workflow-run';
import type { RunInspectorProps } from '@/features/workflows/props/run-inspector.props';
import { getPendingApproval } from '@/features/workflows/utils/workflow-run';

const TEST_ID = 'run-inspector';

/** One run in the context sidebar: what it made, its steps and its actions. */
export default function RunInspector({ label, runId }: RunInspectorProps) {
  const translate = useTranslations('common.automation.workflows.runDetail');
  const { actions, busyAction, error, execution, isLoading } =
    useWorkflowRun(runId);

  if (isLoading) {
    return (
      <div
        aria-label={translate('loading')}
        className="space-y-4 p-4"
        role="status"
      >
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (!execution) {
    return (
      <EmptyState
        description={
          error
            ? getJsonApiErrorMessage(error, translate('failedToLoad'))
            : translate('notFoundDescription')
        }
        title={translate(error ? 'failedToLoad' : 'notFound')}
      />
    );
  }

  const { cancel, download, openRun, openWorkflow, resume, runAgain } = actions;
  const primary = resume ?? cancel ?? runAgain ?? openRun;
  const others = (group: (typeof primary)[]) =>
    group.flatMap((action) => (action && action !== primary ? [action] : []));
  const isBusy = busyAction !== null;

  return (
    <RecordInspector testId={TEST_ID}>
      <RecordInspectorHeader
        badges={
          <>
            <RunStatusBadge
              isAwaitingApproval={getPendingApproval(execution) !== null}
              status={execution.status}
            />
            <Badge variant="secondary">
              {formatEnumLabel(execution.trigger)}
            </Badge>
          </>
        }
        isBusy={isBusy}
        menuGroups={[
          others([runAgain]),
          others([openRun, openWorkflow, download]),
        ]}
        primaryAction={
          primary?.href ? (
            <Button
              asChild
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
              withWrapper={false}
            >
              <Link href={primary.href}>{primary.label}</Link>
            </Button>
          ) : primary ? (
            <Button
              icon={primary.icon}
              isLoading={isBusy}
              label={primary.label}
              onClick={primary.onSelect}
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
              withWrapper={false}
            />
          ) : null
        }
        title={label}
      />
      <RecordInspectorTabs
        ariaLabel={translate('panelTabs')}
        items={[
          {
            content: (
              <div className="space-y-4 p-6">
                <RunApproval execution={execution} />
                <RunFailure
                  execution={execution}
                  isResumable={Boolean(resume)}
                />
                <Card gap={CardGap.SM} label={translate('outputs')}>
                  <RunOutputs execution={execution} />
                </Card>
                <Card gap={CardGap.SM} label={translate('summary')}>
                  <RunFactLine execution={execution} />
                </Card>
              </div>
            ),
            id: 'details',
            isOpen: true,
            label: translate('details'),
          },
          {
            content: (
              <div className="p-6">
                <RunStepList execution={execution} />
              </div>
            ),
            id: 'steps',
            isOpen: true,
            label: translate('steps'),
          },
        ]}
        testId={TEST_ID}
      />
    </RecordInspector>
  );
}
