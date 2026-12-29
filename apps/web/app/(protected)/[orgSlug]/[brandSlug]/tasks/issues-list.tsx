'use client';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import { ButtonSize, ButtonVariant, ViewType } from '@genfeedai/contracts';
import {
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import type {
  IPagedItems,
  TaskPriority,
  TaskStatus,
} from '@genfeedai/contracts/interfaces';
import { cn } from '@helpers/formatting/cn/cn.util';
import { updateCachedQueries } from '@hooks/auth/update-cached-queries/update-cached-queries';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { usePagedAuthedQuery } from '@hooks/auth/use-paged-authed-query/use-paged-authed-query';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { type Task, TasksService } from '@services/management/tasks.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { useQueryClient } from '@tanstack/react-query';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import { SkeletonTable } from '@ui/display/skeleton/skeleton';
import Table from '@ui/display/table/Table';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import ViewMenu from '@ui/navigation/view-menu/ViewMenu';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Textarea } from '@ui/primitives/textarea';
import { CirclePlus, ClipboardCheck, Columns2, List } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import TaskDetailModal from '@/features/tasks/components/task-detail/task-detail-modal';
import type {
  IssuesListAction,
  IssuesListState,
  ViewMode,
} from '@/features/tasks/props/issues-list.props';
import { useTableSort } from '@/hooks/ui/use-table-sort/use-table-sort';
import {
  TASK_DETAIL_QUERY_KEY,
  TASKS_LIST_QUERY_KEY,
} from '@/lib/constants/tasks-query-keys';
import {
  PRIORITY_ORDER,
  STATUS_ORDER,
  TaskPriorityBadge,
  TaskPrioritySelect,
  TaskStatusBadge,
  TaskStatusSelect,
  useTaskPriorityLabels,
  useTaskStatusLabels,
} from './task-pills';

const PREFIX_PATTERN = /^[A-Z]{3}$/;

function TaskPrefixSetup({ organizationId }: { organizationId: string }) {
  const translate = useTranslations('pages.tasks.list');
  const { organizations } = useRoutedOrganization();
  const organization = organizations.find((item) => item.id === organizationId);
  const getService = useAuthedService(
    useCallback((token: string) => OrganizationsService.getInstance(token), []),
  );
  const [prefix, setPrefix] = useState('');
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>(
    'idle',
  );

  if (!organization?.isOwner) {
    return (
      <InlineMessage tone="error">{translate('prefixRequired')}</InlineMessage>
    );
  }
  if (status === 'saved') {
    return (
      <InlineMessage tone="success">{translate('prefixSaved')}</InlineMessage>
    );
  }

  const canSave = PREFIX_PATTERN.test(prefix) && status !== 'saving';
  async function savePrefix() {
    if (!canSave) return;
    setStatus('saving');
    try {
      const service = await getService();
      await service.patch(organizationId, { prefix });
      setStatus('saved');
    } catch (error) {
      // Another session may have completed setup while the dialog was open.
      setStatus(
        error instanceof Error &&
          error.message.includes('Prefix is immutable once set')
          ? 'saved'
          : 'failed',
      );
    }
  }

  return (
    <div className="space-y-2">
      <InlineMessage tone="error">{translate('prefixSetup')}</InlineMessage>
      <div className="flex items-center gap-2">
        <Input
          aria-label={translate('prefixLabel')}
          placeholder={translate('prefixLabel')}
          disabled={status === 'saving'}
          value={prefix}
          maxLength={3}
          onChange={(event) => {
            setPrefix(event.target.value.toUpperCase());
            setStatus('idle');
          }}
        />
        <Button
          type="button"
          size={ButtonSize.SM}
          disabled={!canSave}
          onClick={savePrefix}
        >
          {translate('prefixSave')}
        </Button>
      </div>
      {status === 'failed' && (
        <InlineMessage tone="error">{translate('prefixFailed')}</InlineMessage>
      )}
    </div>
  );
}

/** Columns the tasks endpoint can order by. */
const TASK_SORT_KEYS = ['title', 'status'];

function IssueCard({
  issue,
  onSelect,
}: {
  issue: Task;
  onSelect: (issue: Task) => void;
}) {
  const translate = useTranslations('pages.tasks.list');
  return (
    <Button
      variant={ButtonVariant.UNSTYLED}
      className="block w-full rounded border border-border bg-card/60 p-3 text-left transition-colors hover:bg-muted/60"
      onClick={() => onSelect(issue)}
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <p className="text-sm leading-snug text-foreground">{issue.title}</p>
        <TaskPriorityBadge priority={issue.priority} />
      </div>
      {issue.assigneeUserId ? (
        <span className="text-2xs text-gray-800">{translate('assigned')}</span>
      ) : null}
    </Button>
  );
}

function KanbanColumn({
  status,
  issues,
  onSelect,
}: {
  status: TaskStatus;
  issues: Task[];
  onSelect: (issue: Task) => void;
}) {
  const translate = useTranslations('pages.tasks.list');
  const statusLabels = useTaskStatusLabels();
  return (
    <section
      aria-label={statusLabels[status]}
      className="flex h-full w-72 shrink-0 flex-col rounded-lg bg-card"
    >
      <div className="flex shrink-0 items-center gap-2 px-3 py-2.5">
        <TaskStatusBadge status={status} />
        <span className="text-xs text-muted-foreground">{issues.length}</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
        {issues.map((issue) => (
          <IssueCard issue={issue} key={issue.id} onSelect={onSelect} />
        ))}
        {issues.length === 0 ? (
          <EmptyState title={translate('noTasksKanban')} />
        ) : null}
      </div>
    </section>
  );
}

const TASKS_LIST_KEY = TASKS_LIST_QUERY_KEY;

const EMPTY_TASKS: Task[] = [];

function tasksListQueryKey(organizationId: string, brandId: string | null) {
  return [...TASKS_LIST_KEY, organizationId, brandId] as const;
}

const initialIssuesListState: IssuesListState = {
  createDescription: '',
  createPriority: 'medium',
  createTitle: '',
  isCreating: false,
  showCreateDialog: false,
};

function issuesListReducer(
  state: IssuesListState,
  action: IssuesListAction,
): IssuesListState {
  switch (action.type) {
    case 'SET_SHOW_CREATE_DIALOG':
      return { ...state, showCreateDialog: action.payload };
    case 'SET_CREATE_TITLE':
      return { ...state, createTitle: action.payload };
    case 'SET_CREATE_DESCRIPTION':
      return { ...state, createDescription: action.payload };
    case 'SET_CREATE_PRIORITY':
      return { ...state, createPriority: action.payload };
    case 'SET_CREATING':
      return { ...state, isCreating: action.payload };
    case 'RESET_CREATE_FORM':
      return {
        ...state,
        createDescription: '',
        createPriority: 'medium',
        createTitle: '',
        isCreating: false,
        showCreateDialog: false,
      };
    default:
      return state;
  }
}

export default function IssuesList() {
  const translate = useTranslations('pages.tasks.list');
  const tCommon = useTranslations('common.actions');
  const statusLabels = useTaskStatusLabels();
  const priorityLabels = useTaskPriorityLabels();
  const { brandId: selectedBrandId, organizationId } = useBrand();
  const brandId = selectedBrandId || null;
  const queryClient = useQueryClient();
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [savingId, setSavingId] = useState<string | null>(null);
  const taskId = searchParams.get('taskId');
  // View and filter live in the URL so a refresh or shared link restores them.
  const viewMode: ViewMode =
    searchParams.get('view') === ViewType.KANBAN
      ? ViewType.KANBAN
      : ViewType.LIST;
  const currentPage = Number(searchParams.get('page')) || 1;
  const { search, setSearch } = useAdminSearchParam();
  const { sort, sortKey, sortDirection, onSortChange } = useTableSort({
    allowedKeys: TASK_SORT_KEYS,
  });
  const statusParam = searchParams.get('status');
  const statusFilter: TaskStatus | '' =
    statusParam && STATUS_ORDER.includes(statusParam as TaskStatus)
      ? (statusParam as TaskStatus)
      : '';
  const [createError, setCreateError] = useState<
    'prefixRequired' | 'createFailed' | null
  >(null);
  const [state, dispatch] = useReducer(
    issuesListReducer,
    initialIssuesListState,
  );
  const {
    createDescription,
    createPriority,
    createTitle,
    isCreating,
    showCreateDialog,
  } = state;
  const getTasksService = useAuthedService((token) =>
    TasksService.getInstance(token),
  );

  // The tasks read through React Query, so coming back to the list paints the
  // cached rows at once and refreshes them in the background; another page,
  // search, sort or status keeps the current rows on screen while it loads.
  const scopeKey = tasksListQueryKey(organizationId, brandId);
  const tasksQuery = usePagedAuthedQuery<TasksService, Task>({
    keepPreviousDataWithin: scopeKey,
    queryFn: (service, signal) =>
      service.findAllPage(
        {
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(search ? { search } : {}),
          ...(sort ? { sort } : {}),
          // Brand selected → filter. Brand cleared on org Workspace → all brands.
          ...(brandId ? { brandId } : {}),
          limit: ITEMS_PER_PAGE,
          page: currentPage,
        },
        signal,
      ),
    queryKey: [
      ...scopeKey,
      {
        page: currentPage,
        search,
        sort: sort ?? null,
        status: statusFilter,
      },
    ],
    service: (token: string) => TasksService.getInstance(token),
  });
  const issues = tasksQuery.data?.items ?? EMPTY_TASKS;
  const pageTotals = tasksQuery.data?.totals ?? EMPTY_PAGE_TOTALS;
  const isLoading = tasksQuery.isPending;

  const { error: loadError } = tasksQuery;
  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (loadError) {
      logger.error('Failed to load tasks', loadError);
    }
  }, [loadError]);

  const reloadIssues = useCallback(
    () => queryClient.invalidateQueries({ queryKey: TASKS_LIST_KEY }),
    [queryClient],
  );

  const handleCreateIssue = useCallback(async () => {
    if (!createTitle.trim() || isCreating) return;
    setCreateError(null);
    dispatch({ type: 'SET_CREATING', payload: true });
    try {
      const service = await getTasksService();
      await service.createTask({
        description: createDescription.trim() || undefined,
        priority: createPriority,
        status: 'todo',
        title: createTitle.trim(),
      });
      dispatch({ type: 'RESET_CREATE_FORM' });
      void reloadIssues();
    } catch (error) {
      if (
        error instanceof Error &&
        error.message ===
          'Organization must have a prefix set before creating tasks'
      ) {
        setCreateError('prefixRequired');
      } else {
        setCreateError('createFailed');
        logger.error('Failed to create task', error);
      }
      dispatch({ type: 'SET_CREATING', payload: false });
    }
  }, [
    createTitle,
    createDescription,
    createPriority,
    isCreating,
    getTasksService,
    reloadIssues,
  ]);

  const setUrlParam = useCallback(
    (key: 'status' | 'taskId' | 'view', value: string | null) => {
      const params = new URLSearchParams(searchParams.toString());
      if (value) params.set(key, value);
      else params.delete(key);
      // A new filter changes the result set, so restart from the first page.
      if (key === 'status') params.delete('page');
      router.replace(`${pathname}${params.size ? `?${params}` : ''}`, {
        scroll: false,
      });
    },
    [pathname, router, searchParams],
  );
  const setTaskUrl = useCallback(
    (id: string | null) => setUrlParam('taskId', id),
    [setUrlParam],
  );

  const handleSelectIssue = useCallback(
    (issue: Task) => setTaskUrl(issue.id),
    [setTaskUrl],
  );

  const taskHref = (id: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('taskId', id);
    return `${pathname}?${params}`;
  };

  const taskIndex = taskId
    ? issues.findIndex((item) => item.id === taskId)
    : -1;
  const neighbourIds = {
    next: taskIndex >= 0 ? (issues[taskIndex + 1]?.id ?? null) : null,
    previous: taskIndex > 0 ? (issues[taskIndex - 1]?.id ?? null) : null,
  };

  const updateIssue = async (
    issue: Task,
    input: { status?: TaskStatus; priority?: TaskPriority },
  ) => {
    setSavingId(issue.id);
    try {
      const service = await getTasksService();
      const updated = await service.updateTask(issue.id, input);
      // The pages on screen show the change at once. A cached page nobody
      // shows may now hold the task under the wrong status filter, order or
      // total: it is dropped and reads afresh on the next visit.
      await updateCachedQueries<IPagedItems<Task>>(
        queryClient,
        { queryKey: TASKS_LIST_KEY, type: 'active' },
        (current) => ({
          ...current,
          items: current.items.map((item) =>
            item.id === updated.id ? updated : item,
          ),
        }),
      );
      queryClient.removeQueries({ queryKey: TASKS_LIST_KEY, type: 'inactive' });
      // The task's own page shows the new status and its transitions.
      await updateCachedQueries<Task>(
        queryClient,
        {
          predicate: (query) =>
            (query.state.data as Task | undefined)?.id === updated.id,
          queryKey: TASK_DETAIL_QUERY_KEY,
        },
        () => updated,
      );
      await reloadIssues();
    } catch {
      notificationsService.error(translate('updateTaskError'));
    } finally {
      setSavingId(null);
    }
  };

  const groupedByStatus = STATUS_ORDER.reduce(
    (acc, status) => {
      acc[status] = issues.filter((issue) => issue.status === status);
      return acc;
    },
    {} as Record<TaskStatus, Task[]>,
  );

  const isFiltered = statusFilter.length > 0 || search.length > 0;
  const hasItems = issues.length > 0;
  const isEmpty = !isLoading && !hasItems;
  // Zero tasks and no status filter: start empty — no action bar, CTA in card.
  const isStartEmpty = isEmpty && !isFiltered;
  // Never flash the action bar on first load of an empty unfiltered list
  // (that clip was toolbar → empty card). Show toolbar only when filtered or
  // when we already have rows.
  const showToolbar = isFiltered || hasItems;

  const setCreateDialogOpen = useCallback((open: boolean) => {
    setCreateError(null);
    dispatch({ type: 'SET_SHOW_CREATE_DIALOG', payload: open });
  }, []);
  const openCreateDialog = useCallback(
    () => setCreateDialogOpen(true),
    [setCreateDialogOpen],
  );

  const searchField = showToolbar ? (
    <SearchField
      ariaLabel={translate('search')}
      onSearch={setSearch}
      placeholder={translate('search')}
      value={search}
    >
      <FilterMenu
        facets={[
          {
            defaultValue: 'all',
            key: 'status',
            label: translate('statusColumn'),
            onChange: (value) =>
              setUrlParam('status', value === 'all' ? null : value),
            options: [
              { label: translate('allStatuses'), value: 'all' },
              ...STATUS_ORDER.map((s) => ({
                label: statusLabels[s],
                value: s,
              })),
            ],
            selection: 'single',
            value: statusFilter || 'all',
          },
        ]}
        isAttached
        onClear={() => setUrlParam('status', null)}
      />
    </SearchField>
  ) : undefined;

  // Same Container header chrome as Inbox (mb-4 pb-3 under py-5).
  const toolbar = showToolbar ? (
    <SubbarControls
      secondaryActions={
        hasItems ? (
          <Button
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.SM}
            onClick={openCreateDialog}
          >
            <CirclePlus className="size-4" aria-hidden="true" />
            {translate('newTask')}
          </Button>
        ) : null
      }
      views={
        hasItems ? (
          <ViewMenu
            activeView={viewMode}
            onChange={(nextView) =>
              setUrlParam(
                'view',
                nextView === ViewType.KANBAN ? ViewType.KANBAN : null,
              )
            }
            options={[
              {
                ariaLabel: translate('listView'),
                icon: <List aria-hidden="true" className="size-4" />,
                label: translate('listView'),
                type: ViewType.LIST,
              },
              {
                ariaLabel: translate('kanbanView'),
                icon: <Columns2 aria-hidden="true" className="size-4" />,
                label: translate('kanbanView'),
                type: ViewType.KANBAN,
              },
            ]}
          />
        ) : null
      }
    />
  ) : undefined;

  const renderStatusSelect = (issue: Task) => (
    <TaskStatusSelect
      ariaLabel={translate('statusForTask', {
        title: issue.title,
      })}
      isDisabled={savingId === issue.id}
      value={issue.status}
      onChange={(status) => void updateIssue(issue, { status })}
    />
  );

  const renderPrioritySelect = (issue: Task) => (
    <TaskPrioritySelect
      ariaLabel={translate('priorityForTask', {
        title: issue.title,
      })}
      isDisabled={savingId === issue.id}
      value={issue.priority}
      onChange={(priority) => void updateIssue(issue, { priority })}
    />
  );

  return (
    <Container
      fullWidth
      label={translate('title')}
      leading={searchField}
      refresh={
        <ButtonRefresh
          isRefreshing={tasksQuery.isFetching}
          onClick={() => void tasksQuery.refetch()}
        />
      }
      titleVisibility="sr-only"
      right={toolbar}
    >
      {isLoading ? (
        <SkeletonTable rows={6} columns={4} />
      ) : isEmpty ? (
        <EmptyState
          surface="card"
          icon={ClipboardCheck}
          title={
            isFiltered ? translate('noMatchingTasks') : translate('noTasksYet')
          }
          action={
            isStartEmpty
              ? {
                  label: translate('newTask'),
                  onClick: openCreateDialog,
                  variant: ButtonVariant.DEFAULT,
                }
              : undefined
          }
        />
      ) : viewMode === ViewType.LIST ? (
        <Table<Task>
          ariaLabel={translate('title')}
          items={issues}
          getRowKey={(issue) => issue.id}
          onRowClick={handleSelectIssue}
          onSortChange={onSortChange}
          sortDirection={sortDirection}
          sortKey={sortKey}
          columns={[
            {
              className: 'w-full md:w-auto',
              key: 'title',
              header: translate('taskColumn'),
              sortable: true,
              render: (issue) => (
                <div className="w-full text-left">
                  <Link
                    className="block text-sm font-medium hover:underline"
                    href={taskHref(issue.id)}
                  >
                    {issue.title}
                  </Link>
                  {issue.description ? (
                    <span className="mt-1 block line-clamp-2 text-xs font-normal text-muted-foreground">
                      {issue.description}
                    </span>
                  ) : null}
                  <div className="mt-2 flex flex-wrap items-center gap-2 md:hidden">
                    {renderStatusSelect(issue)}
                    {renderPrioritySelect(issue)}
                  </div>
                </div>
              ),
            },
            {
              className: 'hidden md:table-cell',
              key: 'status',
              header: translate('statusColumn'),
              sortable: true,
              render: renderStatusSelect,
            },
            {
              className: 'hidden md:table-cell',
              key: 'priority',
              header: translate('priorityColumn'),
              render: renderPrioritySelect,
            },
          ]}
        />
      ) : (
        <div
          className="flex h-[calc(100dvh-10rem)] min-h-96 gap-3 overflow-x-auto"
          data-testid="tasks-kanban-board"
        >
          {STATUS_ORDER.map((status) => (
            <KanbanColumn
              issues={groupedByStatus[status]}
              key={status}
              status={status}
              onSelect={handleSelectIssue}
            />
          ))}
        </div>
      )}
      {!isLoading && hasItems ? (
        <AutoPagination showTotal totalLabel="tasks" totals={pageTotals} />
      ) : null}
      {taskId ? (
        <TaskDetailModal
          key={taskId}
          neighbourIds={neighbourIds}
          onClose={() => setTaskUrl(null)}
          onOpenTask={setTaskUrl}
          taskId={taskId}
        />
      ) : null}
      <Dialog open={showCreateDialog} onOpenChange={setCreateDialogOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{translate('createTaskTitle')}</DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4">
            {createError === 'prefixRequired' ? (
              <TaskPrefixSetup
                key={organizationId}
                organizationId={organizationId}
              />
            ) : (
              createError && (
                <InlineMessage tone="error">
                  {translate(createError)}
                </InlineMessage>
              )
            )}
            <div className="space-y-4">
              <div>
                <span className="mb-1 block text-xs font-medium text-muted-foreground">
                  {translate('titleLabel')}
                </span>
                <Input
                  type="text"
                  placeholder={translate('taskTitlePlaceholder')}
                  value={createTitle}
                  onChange={(e) =>
                    dispatch({
                      type: 'SET_CREATE_TITLE',
                      payload: e.target.value,
                    })
                  }
                />
              </div>
              <div>
                <span className="mb-1 block text-xs font-medium text-muted-foreground">
                  {translate('descriptionLabel')}
                </span>
                <Textarea
                  placeholder={translate('descriptionPlaceholder')}
                  rows={4}
                  value={createDescription}
                  onChange={(e) =>
                    dispatch({
                      type: 'SET_CREATE_DESCRIPTION',
                      payload: e.target.value,
                    })
                  }
                />
              </div>
              <div>
                <span className="mb-1 block text-xs font-medium text-muted-foreground">
                  {translate('priorityColumn')}
                </span>
                <Select
                  value={createPriority}
                  onValueChange={(value) =>
                    dispatch({
                      type: 'SET_CREATE_PRIORITY',
                      payload: value as TaskPriority,
                    })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PRIORITY_ORDER.map((priority) => (
                      <SelectItem key={priority} value={priority}>
                        {priorityLabels[priority]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button
              variant={ButtonVariant.GHOST}
              size={ButtonSize.SM}
              onClick={() => setCreateDialogOpen(false)}
            >
              {tCommon('cancel')}
            </Button>
            <Button
              variant={ButtonVariant.DEFAULT}
              size={ButtonSize.SM}
              className={cn(isCreating && 'cursor-not-allowed opacity-50')}
              disabled={isCreating || !createTitle.trim()}
              onClick={handleCreateIssue}
            >
              {isCreating
                ? translate('creating')
                : translate('createTaskTitle')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Container>
  );
}
