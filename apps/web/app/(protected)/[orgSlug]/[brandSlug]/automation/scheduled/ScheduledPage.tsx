'use client';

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
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { EmptyState } from '@ui/primitives/empty-state';
import { RefreshCw } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import { ScheduleEditDialogs } from '@/features/automation/components/ScheduleEditDialogs';
import type { SchedulesViewProps } from '@/features/automation/props/runs-page.props';
import type { ScheduleEditTarget } from '@/features/automation/props/schedule-edit-dialogs.props';
import type { ScheduledItem } from '@/features/automation/props/scheduled.props';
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

/** Every schedule with its actions: the Runs page's schedules view. */
export default function ScheduledPage({
  controls,
  onNewConversation,
}: SchedulesViewProps) {
  const translatePage = useTranslations('common.automation.runsPage');
  const translate = useTranslations('common.automation.scheduled');
  const collectionScope = useCollectionScope();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { search, setSearch } = useAdminSearchParam();
  const [editing, setEditing] = useState<ScheduleEditTarget | null>(null);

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
      label={translatePage('title')}
      leading={searchField}
      refresh={
        <ButtonRefresh
          isRefreshing={isRefreshing}
          onClick={() => void handleRefresh()}
        />
      }
      right={controls}
      titleVisibility="sr-only"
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
            onClick: onNewConversation,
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
            onEditConversation={(id) =>
              setEditing({ id, kind: 'conversation' })
            }
            onEditWorkflowSchedule={(id) =>
              setEditing({ id, kind: 'workflow' })
            }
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

      <ScheduleEditDialogs
        brandId={listParams.brandId}
        conversations={conversations}
        editing={editing}
        onClose={() => setEditing(null)}
        onSaved={() => void refresh()}
      />
    </Container>
  );
}
