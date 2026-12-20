'use client';
import {
  AgentFailureReason,
  type AgentFailureResolution,
  ButtonSize,
  ButtonVariant,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import type { TableAction, TableColumn } from '@props/ui/display/table.props';
import { WorkflowExecutionsService } from '@services/automation/workflow-executions.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import { CopyButton } from '@ui/buttons/CopyButton';
import SearchField from '@ui/content/search-field/SearchField';
import RowSidebarSection from '@ui/display/row-sidebar/RowSidebarSection';
import { createSummaryRowSidebar } from '@ui/display/table/summary-row-sidebar';
import Table from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import TableOrganizationCell from '@ui/display/table/TableOrganizationCell';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import LazyLoadingFallback from '@ui/loading/fallback/LazyLoadingFallback';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { CircleCheck, CirclePlus, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import {
  buildFailureClipboardText,
  buildFailureIssueUrl,
  summarizeFailureError,
} from './failure-presentation';

const RESOLUTIONS: AgentFailureResolution[] = ['open', 'resolved', 'all'];
const EMPTY_FAILURES: IWorkflowExecution[] = [];

export default function AgentFailuresPage() {
  const translate = useTranslations('pages.agentFailures');
  const getService = useAuthedService((token: string) =>
    WorkflowExecutionsService.getInstance(token),
  );
  const [reason, setReason] = useState<AgentFailureReason>();
  const [resolution, setResolution] = useState<AgentFailureResolution>('open');
  const [pendingId, setPendingId] = useState<string>();
  const [offset, setOffset] = useState(0);
  const { search, setSearch } = useAdminSearchParam();
  const queryClient = useQueryClient();

  // Cached per filter set and offset: coming back to Failures paints the rows
  // it already has while it refreshes, and paging keeps the current rows on
  // screen.
  const filterKey = ['admin', 'agent-failures', { reason, resolution, search }];
  const failuresQuery = useAuthedQuery({
    keepPreviousDataWithin: filterKey,
    queryFn: async (service, signal) => {
      try {
        return await service.listAdminFailures(
          reason,
          offset,
          signal,
          resolution,
          search,
        );
      } catch (error) {
        if (!signal.aborted) {
          logger.error('Failed to load agent failures', error);
        }
        throw error;
      }
    },
    queryKey: [...filterKey, { offset }],
    service: (token: string) => WorkflowExecutionsService.getInstance(token),
  });
  const failures = failuresQuery.data ?? EMPTY_FAILURES;
  const state: 'loading' | 'ready' | 'error' = failuresQuery.isLoading
    ? 'loading'
    : failuresQuery.isError
      ? 'error'
      : 'ready';
  const { isFetching: isRefreshing, refetch } = failuresQuery;
  const refreshFailures = useCallback(() => {
    void refetch();
  }, [refetch]);

  function changeSearch(value: string) {
    setSearch(value);
    setOffset(0);
  }

  function changeReason(value: string) {
    setReason(Object.values(AgentFailureReason).find((item) => item === value));
    setOffset(0);
  }

  function changeResolution(value: string) {
    setResolution(RESOLUTIONS.find((item) => item === value) ?? 'open');
    setOffset(0);
  }

  async function setResolved(run: IWorkflowExecution, isResolved: boolean) {
    setPendingId(run.id);
    try {
      const service = await getService();
      const updated = await service.setAdminFailureResolved(run.id, isResolved);
      queryClient.setQueriesData<IWorkflowExecution[]>(
        { queryKey: filterKey },
        (current) =>
          resolution === 'all'
            ? current?.map((item) =>
                item.id === run.id
                  ? { ...item, failureResolvedAt: updated.failureResolvedAt }
                  : item,
              )
            : current?.filter((item) => item.id !== run.id),
      );
    } catch (error) {
      logger.error('Failed to update agent failure', error);
      NotificationsService.getInstance().error(translate('actionError'));
    } finally {
      setPendingId(undefined);
    }
  }

  function createIssue(run: IWorkflowExecution) {
    const summary = summarizeFailureError(run.error);
    window.open(
      buildFailureIssueUrl(run, summary),
      '_blank',
      'noopener,noreferrer',
    );
  }

  const rowActions: TableAction<IWorkflowExecution>[] = [
    {
      icon: (run) => (run.failureResolvedAt ? <RotateCcw /> : <CircleCheck />),
      isDisabled: (run) => pendingId === run.id,
      onClick: (run) => void setResolved(run, !run.failureResolvedAt),
      tooltip: (run) =>
        translate(
          run.failureResolvedAt ? 'actions.reopen' : 'actions.markResolved',
        ),
    },
    {
      icon: <CirclePlus />,
      onClick: (run) => createIssue(run),
      tooltip: translate('actions.createIssue'),
    },
  ];

  // The status filter already says which rows are open or resolved, so the
  // badge column only earns its width when the list mixes both.
  const columns: TableColumn<IWorkflowExecution>[] = [
    {
      header: translate('columns.organization'),
      key: 'organizationId',
      render: (run) => (
        <TableOrganizationCell
          fallback={run.organizationId}
          href={`${APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}/${run.organizationId}`}
          linkLabel={translate('openOrganization', {
            name: run.organization?.label ?? run.organizationId,
          })}
          name={run.organization?.label}
        />
      ),
    },
    {
      className: 'whitespace-nowrap',
      header: translate('columns.workflow'),
      key: 'workflowId',
      render: (run) => run.workflow?.label ?? run.workflowId,
    },
    {
      header: translate('columns.failedAt'),
      key: 'completedAt',
      render: (run) => (
        <TableDateCell value={run.completedAt ?? run.createdAt} />
      ),
    },
    ...(resolution === 'all'
      ? [
          {
            header: translate('columns.status'),
            key: 'failureResolvedAt',
            render: (run: IWorkflowExecution) => (
              <Badge variant={run.failureResolvedAt ? 'success' : 'warning'}>
                {translate(
                  `statuses.${run.failureResolvedAt ? 'resolved' : 'open'}`,
                )}
              </Badge>
            ),
          },
        ]
      : []),
    {
      className: 'whitespace-nowrap',
      header: translate('columns.reason'),
      key: 'failureReason',
      render: (run) => (
        <Badge variant="outline">
          {translate(
            `reasons.${run.failureReason ?? AgentFailureReason.UNKNOWN}`,
          )}
        </Badge>
      ),
    },
    {
      className: 'w-full min-w-48 max-w-0',
      header: translate('columns.error'),
      key: 'error',
      render: (run) => (
        <span className="block truncate">
          {summarizeFailureError(run.error) ||
            run.failure?.summary ||
            translate('noError')}
        </span>
      ),
    },
  ];

  const rowSidebar = createSummaryRowSidebar<IWorkflowExecution>({
    getBadges: (run) => (
      <>
        <Badge variant={run.failureResolvedAt ? 'success' : 'warning'}>
          {translate(`statuses.${run.failureResolvedAt ? 'resolved' : 'open'}`)}
        </Badge>
        <Badge variant="outline">
          {translate(
            `reasons.${run.failureReason ?? AgentFailureReason.UNKNOWN}`,
          )}
        </Badge>
      </>
    ),
    getFacts: (run) => [
      { id: 'run', label: translate('columns.run'), value: run.id },
      {
        id: 'workflow',
        label: translate('columns.workflow'),
        value: run.workflow?.label ?? run.workflowId,
      },
      {
        id: 'failedAt',
        label: translate('columns.failedAt'),
        value: formatShortDate(run.completedAt ?? run.createdAt),
      },
    ],
    getId: (run) => run.id,
    getOpenHref: (run) =>
      `${APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}/${run.organizationId}`,
    getSubtitle: (run) => run.workflow?.label ?? run.workflowId,
    getTitle: (run) => run.organization?.label ?? run.organizationId,
    kind: 'finding',
    openLabel: translate('openOrganizationShort'),
    renderExtra: (run) => (
      <div className="flex flex-col gap-4 px-4 pb-4">
        <RowSidebarSection title={translate('fullError')}>
          <p className="whitespace-pre-wrap break-words font-mono text-xs">
            {run.error ?? translate('noError')}
          </p>
        </RowSidebarSection>
        <RowSidebarSection title={translate('recovery')}>
          <p className="text-xs">
            {run.failure?.recovery ?? translate('recoveryFallback')}
          </p>
        </RowSidebarSection>
        <CopyButton
          className="self-start"
          copiedLabel={translate('actions.copied')}
          isSilent
          // A new run in the sidebar starts from "Copy" again.
          key={run.id}
          label={translate('actions.copy')}
          showLabel
          size={ButtonSize.SM}
          value={() => buildFailureClipboardText(run)}
          variant={ButtonVariant.SECONDARY}
        />
      </div>
    ),
  });

  return (
    <AdminPageShell
      title={translate('title')}
      onRefresh={refreshFailures}
      isRefreshing={isRefreshing}
      search={
        <SearchField
          ariaLabel={translate('search')}
          onSearch={changeSearch}
          placeholder={translate('search')}
          value={search}
        >
          <FilterMenu
            isAttached
            facets={[
              {
                defaultValue: 'open',
                key: 'resolution',
                label: translate('resolutionFilter'),
                onChange: changeResolution,
                options: RESOLUTIONS.map((value) => ({
                  label: translate(`resolutions.${value}`),
                  value,
                })),
                selection: 'single',
                value: resolution,
              },
              {
                defaultValue: 'all',
                key: 'reason',
                label: translate('reasonFilter'),
                onChange: changeReason,
                options: [
                  { label: translate('allReasons'), value: 'all' },
                  ...Object.values(AgentFailureReason).map((value) => ({
                    label: translate(`reasons.${value}`),
                    value,
                  })),
                ],
                selection: 'single',
                value: reason ?? 'all',
              },
            ]}
            onClear={() => {
              changeResolution('open');
              changeReason('all');
            }}
          />
        </SearchField>
      }
    >
      <WorkspaceSurface
        framed={state === 'ready' && failures.length > 0}
        tone="muted"
      >
        {state === 'loading' ? (
          <LazyLoadingFallback className="min-h-0" variant="grid" />
        ) : state === 'error' ? (
          <Alert variant="destructive" icon={false}>
            <AlertDescription>{translate('loadError')}</AlertDescription>
            <Button label={translate('retry')} onClick={refreshFailures} />
          </Alert>
        ) : failures.length === 0 ? (
          <EmptyState title={translate(search ? 'emptySearch' : 'empty')} />
        ) : (
          <Table<IWorkflowExecution>
            ariaLabel={translate('title')}
            columns={columns}
            framed={false}
            getRowKey={(run) => run.id}
            items={failures}
            actions={rowActions}
            rowSidebar={rowSidebar}
          />
        )}
        {offset > 0 || failures.length >= 20 ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              label={translate('previous')}
              withWrapper={false}
              variant={ButtonVariant.SECONDARY}
              isDisabled={offset === 0 || isRefreshing}
              onClick={() => setOffset((value) => Math.max(0, value - 20))}
            />
            <Button
              label={translate('next')}
              withWrapper={false}
              variant={ButtonVariant.SECONDARY}
              isDisabled={state !== 'ready' || failures.length < 20}
              onClick={() => setOffset((value) => value + 20)}
            />
          </div>
        ) : null}
      </WorkspaceSurface>
    </AdminPageShell>
  );
}
