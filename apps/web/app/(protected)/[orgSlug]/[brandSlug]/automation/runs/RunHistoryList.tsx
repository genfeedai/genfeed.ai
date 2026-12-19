'use client';

import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers/automation/workflow-execution.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { TableColumn } from '@props/ui/display/table.props';
import AppTable from '@ui/display/table/Table';
import TableRowSummary from '@ui/display/table/TableRowSummary';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Badge } from '@ui/primitives/badge';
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
  getExecutionStatusLabel,
} from '@/features/automation/utils/workflow-execution.helpers';
import { failureMessageKey } from '@/features/home/workflow-run-presentation';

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
  const translateExecutions = useTranslations(
    'common.automation.workflows.executions',
  );
  const { href } = useOrgUrl();
  const getRunLabel = useCallback(
    (execution: IWorkflowExecution): string =>
      getWorkflowExecutionLabel(execution, translate('unavailableWorkflow')),
    [translate],
  );

  const columns = useMemo<TableColumn<IWorkflowExecution>[]>(
    () => [
      {
        className: 'w-full max-w-0',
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
        className: 'w-32',
        header: translate('columnStatus'),
        key: 'status',
        sortable: true,
        render: (execution) => (
          <Badge
            status={execution.status.toLowerCase()}
            className="w-28 justify-center"
          >
            {getExecutionStatusLabel(execution.status, translate)}
          </Badge>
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

  const renderRunSummary = (execution: IWorkflowExecution) => {
    const credits = getExecutionCredits(execution);
    return (
      <TableRowSummary
        badges={
          <Badge status={execution.status.toLowerCase()}>
            {getExecutionStatusLabel(execution.status, translate)}
          </Badge>
        }
        facts={[
          {
            id: 'trigger',
            label: translateExecutions('trigger'),
            value: execution.trigger?.replaceAll('_', ' '),
          },
          {
            id: 'credits',
            label: translate('columnCredits'),
            value:
              credits.value > 0
                ? `${credits.isEstimate ? '~' : ''}${credits.value.toLocaleString('en-US')}`
                : undefined,
          },
          {
            id: 'duration',
            label: translate('columnDuration'),
            value: getExecutionDurationMs(execution)
              ? formatExecutionDuration(getExecutionDurationMs(execution))
              : undefined,
          },
          {
            id: 'started',
            label: translate('columnStarted'),
            value: formatExecutionRelativeTime(execution.createdAt, translate),
          },
          {
            id: 'error',
            label: translateExecutions('accounting.error'),
            value: isFailedRun(execution)
              ? translateCommon(failureMessageKey(execution))
              : undefined,
          },
        ]}
        openHref={href(`${APP_ROUTES.AUTOMATION.RUNS}/${execution.id}`)}
        openLabel={translateExecutions('viewDetails')}
      />
    );
  };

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
          getSubtitle: (execution) =>
            getExecutionStatusLabel(execution.status, translate),
          getTitle: getRunLabel,
          kind: 'run',
          render: renderRunSummary,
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
