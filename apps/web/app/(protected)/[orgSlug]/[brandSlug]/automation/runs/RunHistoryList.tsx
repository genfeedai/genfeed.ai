'use client';

import {
  ButtonSize,
  ButtonVariant,
  isTerminalWorkflowExecutionStatus,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { APP_ROUTES, EMPTY_PAGE_TOTALS } from '@genfeedai/contracts/constants';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers/automation/workflow-execution.helper';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { TableColumn } from '@props/ui/display/table.props';
import AppTable from '@ui/display/table/Table';
import TableGroupHeading from '@ui/display/table/TableGroupHeading';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import type { RunHistoryListProps } from '@/features/automation/props/run-history-list.props';
import type { WorkflowExecutionTranslate } from '@/features/automation/props/workflow-execution.props';
import {
  formatExecutionDuration,
  formatExecutionRelativeTime,
  getExecutionDurationMs,
} from '@/features/automation/utils/workflow-execution.helpers';
import { failureMessageKey } from '@/features/home/workflow-run-presentation';
import RunThumbnail from '@/features/workflows/components/run-detail/RunThumbnail';
import RunInspector from '@/features/workflows/components/run-inspector/RunInspector';
import RunStatusBadge from '@/features/workflows/components/run-inspector/RunStatusBadge';
import { getPendingApproval } from '@/features/workflows/utils/workflow-run';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';

function isFailedRun(execution: IWorkflowExecution): boolean {
  return execution.status === WorkflowExecutionStatus.FAILED;
}

function detailColumns(
  translate: WorkflowExecutionTranslate,
): TableColumn<IWorkflowExecution>[] {
  return [
    {
      className: 'hidden w-24 text-right md:table-cell',
      header: translate('columnDuration'),
      key: 'durationMs',
      sortable: true,
      render: (execution) =>
        formatExecutionDuration(getExecutionDurationMs(execution)),
    },
    {
      className: 'hidden w-28 text-right md:table-cell',
      header: translate('columnStarted'),
      key: 'createdAt',
      sortable: true,
      render: (execution) =>
        formatExecutionRelativeTime(execution.createdAt, translate),
    },
  ];
}

function isActiveRun(execution: IWorkflowExecution): boolean {
  return !isTerminalWorkflowExecutionStatus(execution.status);
}

/**
 * Runs in the shared table, each with a small picture of what it made. The
 * compact form is for narrow places: a whole row opens the run.
 */
export default function RunHistoryList({
  executions,
  pageTotals = EMPTY_PAGE_TOTALS,
  isCompact = false,
  isGrouped = false,
  isLoading,
  isPaginated = false,
  onCancel,
  onClearFilter,
  onSortChange,
  sortDirection,
  sortKey,
}: RunHistoryListProps) {
  const translate = useTranslations('pages.automation.workflowExecutions');
  const translateCommon = useTranslations('common');
  const { href } = useOrgUrl();
  const getRunLabel = useCallback(
    (execution: IWorkflowExecution): string =>
      getWorkflowExecutionLabel(execution, translate('unavailableWorkflow')),
    [translate],
  );

  const previewIds = useMemo(
    () => executions.flatMap((execution) => execution.outputPreview?.id ?? []),
    [executions],
  );
  const previews = useIngredientsById(previewIds);
  // What runs now comes first; the server's order holds within each group.
  const items = useMemo(
    () =>
      isGrouped
        ? [
            ...executions.filter(isActiveRun),
            ...executions.filter((execution) => !isActiveRun(execution)),
          ]
        : executions,
    [executions, isGrouped],
  );

  const columns = useMemo<TableColumn<IWorkflowExecution>[]>(
    () => [
      {
        className: isCompact ? 'w-full max-w-0' : 'w-full min-w-32 max-w-0',
        header: translate('columnRun'),
        key: 'label',
        render: (execution) => (
          <div className="flex min-w-0 items-center gap-3">
            <RunThumbnail
              execution={execution}
              ingredient={previews.get(execution.outputPreview?.id ?? '')}
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">
                {getRunLabel(execution)}
              </p>
              {/* Narrow places have no room for a column of their own. */}
              <p
                className={cn(
                  'truncate text-xs text-muted-foreground',
                  !isCompact && 'md:hidden',
                )}
              >
                {formatExecutionRelativeTime(execution.createdAt, translate)}
              </p>
              {!isCompact && isFailedRun(execution) ? (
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
          </div>
        ),
      },
      {
        className: isCompact ? 'whitespace-nowrap text-right' : 'md:w-44',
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
      ...(isCompact ? [] : detailColumns(translate)),
    ],
    [getRunLabel, isCompact, previews, translate, translateCommon],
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
        items={items}
        hideHeader={isCompact}
        onSortChange={onSortChange}
        sortDirection={sortDirection}
        sortKey={sortKey}
        getGroupHeading={
          isGrouped && items.some(isActiveRun)
            ? (execution) => {
                const key = isActiveRun(execution) ? 'runningNow' : 'pastRuns';
                return {
                  content: (
                    <TableGroupHeading>{translate(key)}</TableGroupHeading>
                  ),
                  key,
                };
              }
            : undefined
        }
        renderRowActions={
          onCancel
            ? (execution) =>
                isActiveRun(execution) ? (
                  <Button
                    label={translate('cancel')}
                    onClick={() => onCancel(execution.id)}
                    size={ButtonSize.SM}
                    variant={ButtonVariant.SECONDARY}
                    withWrapper={false}
                  />
                ) : null
            : undefined
        }
        rowSidebar={
          isCompact
            ? undefined
            : {
                getId: (execution) => execution.id,
                getTitle: getRunLabel,
                hasOwnTitle: true,
                kind: 'run',
                render: (execution) => (
                  <RunInspector
                    label={getRunLabel(execution)}
                    runId={execution.id}
                  />
                ),
              }
        }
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
