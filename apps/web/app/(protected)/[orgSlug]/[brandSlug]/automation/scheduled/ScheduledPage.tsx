'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import {
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import { SkeletonTable } from '@ui/display/skeleton/skeleton';
import { ErrorFallback } from '@ui/error/ErrorFallback';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Plus, RefreshCw } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import { ScheduledConversationDialog } from '@/features/automation/components/ScheduledConversationDialog';
import type { ScheduledItem } from '@/features/automation/props/scheduled.props';
import { WorkflowScheduleDialog } from '@/features/workflows/components/schedule/WorkflowScheduleDialog';
import { useConfirmWorkflowRun } from '@/features/workflows/hooks/use-confirm-workflow-run';
import ScheduledTable from './ScheduledTable';
import {
  filterScheduledItems,
  SCHEDULED_KINDS,
  SCHEDULED_STATUSES,
} from './scheduled-items';
import { useScheduledItems } from './use-scheduled-items';

const SKELETON_ROWS = 6;

/** The values of one multi-value query param (`?type=agent,workflow`). */
function readListParam(value: string | null): string[] {
  return value ? value.split(',').filter(Boolean) : [];
}

export default function ScheduledPage() {
  const translate = useTranslations('common.automation.scheduled');
  const collectionScope = useCollectionScope();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { search, setSearch } = useAdminSearchParam();
  const [scheduleWorkflowId, setScheduleWorkflowId] = useState<string | null>(
    null,
  );

  // 'new' opens the create dialog; an id opens that conversation for editing.
  const [conversationDialog, setConversationDialog] = useState<
    'new' | string | null
  >(null);

  const listParams = toBrandListParams(collectionScope);
  const {
    conversations,
    error,
    isLoading,
    items,
    onRunNow,
    onToggle,
    refresh,
  } = useScheduledItems({
    ...listParams,
    isReady: isCollectionFetchReady(collectionScope),
  });
  const confirmRun = useConfirmWorkflowRun();
  const handleRunNow = useCallback(
    (item: ScheduledItem) =>
      confirmRun({
        name: item.name,
        onConfirm: () => onRunNow(item),
        workflowId: item.kind === 'workflow' ? item.id : undefined,
      }),
    [confirmRun, onRunNow],
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await refresh();
    } finally {
      setIsRefreshing(false);
    }
  }, [refresh]);
  const editedConversation = conversations.find(
    (conversation) => conversation.id === conversationDialog,
  );

  // Filters live in the URL so a refresh or a shared link restores them.
  const typeParam = searchParams.get('type');
  const statusParam = searchParams.get('status');
  const kinds = useMemo(() => readListParam(typeParam), [typeParam]);
  const statuses = useMemo(() => readListParam(statusParam), [statusParam]);
  const currentPage = Number(searchParams.get('page')) || 1;

  const setListParam = useCallback(
    (key: 'status' | 'type', values: string[]) => {
      const params = new URLSearchParams(searchParams.toString());
      if (values.length > 0) params.set(key, values.join(','));
      else params.delete(key);
      // A new filter changes the result set, so restart from the first page.
      params.delete('page');
      router.replace(`${pathname}${params.size ? `?${params}` : ''}`, {
        scroll: false,
      });
    },
    [pathname, router, searchParams],
  );

  const filtered = useMemo(
    () => filterScheduledItems(items, { kinds, query: search, statuses }),
    [items, kinds, search, statuses],
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE));
  const page = Math.min(Math.max(currentPage, 1), totalPages);
  const pageItems = filtered.slice(
    (page - 1) * ITEMS_PER_PAGE,
    page * ITEMS_PER_PAGE,
  );

  const isFiltered = kinds.length > 0 || statuses.length > 0 || search !== '';
  const hasLoadError = error !== null && !isLoading;
  const isEmpty = !isLoading && !hasLoadError && items.length === 0;

  const searchField =
    isEmpty || hasLoadError ? undefined : (
      <SearchField
        ariaLabel={translate('search')}
        onSearch={setSearch}
        placeholder={translate('search')}
        value={search}
      >
        <FilterMenu
          facets={[
            {
              key: 'type',
              label: translate('filters.type'),
              onChange: (values) => setListParam('type', values),
              options: SCHEDULED_KINDS.map((kind) => ({
                label: translate(`kind.${kind}`),
                value: kind,
              })),
              selection: 'multiple',
              values: kinds,
            },
            {
              key: 'status',
              label: translate('filters.status'),
              onChange: (values) => setListParam('status', values),
              options: SCHEDULED_STATUSES.map((status) => ({
                label: translate(`status.${status}`),
                value: status,
              })),
              selection: 'multiple',
              values: statuses,
            },
          ]}
          isAttached
          onClear={() => {
            const params = new URLSearchParams(searchParams.toString());
            params.delete('type');
            params.delete('status');
            params.delete('page');
            router.replace(`${pathname}${params.size ? `?${params}` : ''}`, {
              scroll: false,
            });
          }}
        />
      </SearchField>
    );

  return (
    <Container
      icon={RefreshCw}
      label={translate('title')}
      leading={searchField}
      refresh={
        <ButtonRefresh
          isRefreshing={isRefreshing}
          onClick={() => void handleRefresh()}
        />
      }
      right={
        isLoading || hasLoadError || isEmpty ? undefined : (
          <SubbarControls
            primaryAction={
              <Button
                icon={<Plus className="size-4" />}
                label={translate('newConversation')}
                onClick={() => setConversationDialog('new')}
                variant={ButtonVariant.DEFAULT}
              />
            }
          />
        )
      }
    >
      {isLoading ? (
        <SkeletonTable columns={4} rows={SKELETON_ROWS} />
      ) : hasLoadError ? (
        <ErrorFallback
          resetErrorBoundary={() => void refresh()}
          title={translate('loadError')}
        />
      ) : isEmpty ? (
        <EmptyState
          action={{
            label: translate('empty.action'),
            onClick: () => setConversationDialog('new'),
          }}
          description={translate('empty.description')}
          icon={RefreshCw}
          surface="card"
          title={translate('empty.title')}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <ScheduledTable
            isFiltered={isFiltered}
            items={pageItems}
            onEditConversation={setConversationDialog}
            onEditWorkflowSchedule={setScheduleWorkflowId}
            onRunNow={handleRunNow}
            onToggle={onToggle}
          />
          <AutoPagination
            showTotal
            totalLabel={translate('paginationLabel')}
            totals={{ totalDocs: filtered.length, totalPages }}
          />
        </div>
      )}

      {conversationDialog === 'new' || editedConversation ? (
        <ScheduledConversationDialog
          brandId={listParams.brandId}
          conversation={editedConversation}
          key={conversationDialog}
          onOpenChange={(isOpen) => {
            if (!isOpen) setConversationDialog(null);
          }}
          onSaved={() => void refresh()}
        />
      ) : null}

      {scheduleWorkflowId ? (
        <WorkflowScheduleDialog
          isOpen
          onOpenChange={(isOpen) => {
            if (!isOpen) setScheduleWorkflowId(null);
          }}
          onSaved={() => void refresh()}
          workflowId={scheduleWorkflowId}
        />
      ) : null}
    </Container>
  );
}
