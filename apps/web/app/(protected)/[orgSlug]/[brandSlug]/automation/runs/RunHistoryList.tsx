'use client';

import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers/automation/workflow-execution.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { TableColumn } from '@props/ui/display/table.props';
import AppTable from '@ui/display/table/Table';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { InlineMessage } from '@ui/primitives/inline-message';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import type { RunHistoryListProps } from '@/features/automation/props/run-history-list.props';
import {
  formatExecutionDuration,
  formatExecutionRelativeTime,
  getExecutionCredits,
  getExecutionDurationMs,
} from '@/features/automation/utils/workflow-execution.helpers';
import { failureMessageKey } from '@/features/home/workflow-run-presentation';
import RunInspector from '@/features/workflows/components/run-inspector/RunInspector';
import RunStatusBadge from '@/features/workflows/components/run-inspector/RunStatusBadge';
import { getPendingApproval } from '@/features/workflows/utils/workflow-run';

function isFailedRun(execution: IWorkflowExecution): boolean {
  return execution.status === WorkflowExecutionStatus.FAILED;
}

export default function RunHistoryList({
  executions,
  pageTotals,
  isLoading,
  isPaginated = false,
  onClearFilter,
  onSortChange,
  sortDirection,
  sortKey,
}: RunHistoryListProps) {
  const translate = useTranslations('common.automation.workflowExecutions');
  const translateCommon = useTranslations('common');
  const { href } = useOrgUrl();
  const getRunLabel = useCallback(
    (execution: IWorkflowExecution): string =>
      getWorkflowExecutionLabel(execution, translate('unavailableWorkflow')),
    [translate],
  );

  const columns = useMemo<TableColumn<IWorkflowExecution>[]>(
    () => [
      {
        className: 'w-full min-w-48 max-w-0',
        header: translate('columnRun'),
        key: 'label',
        render: (execution) => (
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-foreground">
              {getRunLabel(execution)}
            </p>
            {isFailedRun(execution) ? (
              <InlineMessage
                className="truncate"
                role="none"
                size="xs"
                tone="error"
              >
                {translateCommon(failureMessageKey(execution))}
              </InlineMessage>
            ) : null}
          </div>
        ),
      },
      {
        className: 'w-44',
        header: translate('columnStatus'),
        key: 'status',
        sortable: true,
        render: (execution) => (
          <RunStatusBadge
            isAwaitingApproval={getPendingApproval(execution) !== null}
            status={execution.status}
          />
        ),
      },
      {
        className: 'w-24 text-right',
        header: translate('columnCredits'),
        key: 'credits',
        render: (execution) => {
          const credits = getExecutionCredits(execution);
          if (credits.value <= 0) return '—';
          const formatted = credits.value.toLocaleString('en-US');
          return credits.isEstimate ? (
            <SimpleTooltip label={translate('creditsEstimated')}>
              <span>~{formatted}</span>
            </SimpleTooltip>
          ) : (
            formatted
          );
        },
      },
      {
        className: 'w-24 text-right',
        header: translate('columnDuration'),
        key: 'durationMs',
        sortable: true,
        render: (execution) =>
          formatExecutionDuration(getExecutionDurationMs(execution)),
      },
      {
        className: 'w-28 text-right',
        header: translate('columnStarted'),
        key: 'createdAt',
        sortable: true,
        render: (execution) =>
          formatExecutionRelativeTime(execution.createdAt, translate),
      },
    ],
    [getRunLabel, translate, translateCommon],
  );

  return (
    <div className="flex flex-col gap-4">
      <AppTable<IWorkflowExecution>
        ariaLabel={translate('recentRuns')}
        columns={columns}
        emptyLabel={
          onClearFilter ? translate('emptyFiltered') : translate('empty')
        }
        getItemId={(execution) => execution.id}
        getRowKey={(execution) => execution.id}
        getRowLink={(execution) => ({
          href: href(`${APP_ROUTES.AUTOMATION.RUNS}/${execution.id}`),
          label: getRunLabel(execution),
        })}
        isLoading={isLoading && executions.length === 0}
        items={executions}
        label={translate('recentRuns')}
        onSortChange={onSortChange}
        sortDirection={sortDirection}
        sortKey={sortKey}
        rowSidebar={{
          getId: (execution) => execution.id,
          getTitle: getRunLabel,
          kind: 'run',
          render: (execution) => (
            <RunInspector label={getRunLabel(execution)} runId={execution.id} />
          ),
        }}
      />
      {isPaginated && !isLoading && executions.length > 0 ? (
        <AutoPagination
          totals={pageTotals}
          showTotal
          totalLabel={translate('paginationLabel')}
        />
      ) : null}
    </div>
  );
}
