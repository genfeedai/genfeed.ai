import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { ModelCategory, PageScope } from '@genfeedai/contracts';
import {
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import type {
  IElementBlacklist,
  IQueryParams,
} from '@genfeedai/contracts/interfaces';
import type { IElementContentProps } from '@genfeedai/contracts/interfaces/ui/elements-content.interface';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { usePagedAuthedQuery } from '@hooks/auth/use-paged-authed-query/use-paged-authed-query';
import { useRefreshScope } from '@hooks/auth/use-refresh-scope/use-refresh-scope';
import type { ElementBlacklist } from '@models/elements/blacklist.model';
import type { TableColumn } from '@props/ui/display/table.props';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { BlacklistsService } from '@services/elements/blacklists.service';
import ElementScopeBadge from '@ui/display/element-scope-badge/ElementScopeBadge';
import { buildElementFacts } from '@ui/display/element-scope-badge/element-row-sidebar';
import { createSummaryRowSidebar } from '@ui/display/table/summary-row-sidebar';
import AppTable from '@ui/display/table/Table';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Badge } from '@ui/primitives/badge';
import { Checkbox } from '@ui/primitives/checkbox';
import { Trash2 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useCallback, useState } from 'react';
import { useAdminOrgBrandParams } from '@/components/content/admin-filters/AdminOrgBrandUrlFilter';
import { LazyModalBlacklist } from '@/components/lazy/modal/LazyModal';
import { useElementCopy } from '@/hooks/i18n/use-element-copy/use-element-copy';
import { useInlineRecordSave } from '@/hooks/ui/use-inline-record-save/use-inline-record-save';
import { useListParentBridge } from '@/hooks/ui/use-list-parent-bridge/use-list-parent-bridge';
import { useTableSort } from '@/hooks/ui/use-table-sort/use-table-sort';
import { useNotifyOnLoadError } from '@/hooks/utils/use-notify-on-load-error/use-notify-on-load-error';

const EMPTY_BLACKLISTS: ElementBlacklist[] = [];

const BLACKLIST_SORT_KEYS = ['label', 'key', 'category'];

function BlacklistsListContent({
  filters,
  scope = PageScope.BRAND,
  onLoadingChange,
  onRefreshingChange,
  onRefresh,
}: IElementContentProps) {
  const elementCopy = useElementCopy('blacklist');
  const notificationsService = NotificationsService.getInstance();
  const rowSidebarT = useTranslations('ui.rowSidebar');
  const fieldsT = useTranslations('ui.rowSidebar.fields');
  const categoriesT = useTranslations('ui.rowSidebar.categories');
  const categoryOptions = [
    { label: categoriesT('video'), value: ModelCategory.VIDEO },
    { label: categoriesT('image'), value: ModelCategory.IMAGE },
    { label: categoriesT('text'), value: ModelCategory.TEXT },
    { label: categoriesT('music'), value: ModelCategory.MUSIC },
  ];
  const { openConfirm } = useConfirmModal();

  const getBlacklistsService = useAuthedService(
    useCallback((token: string) => BlacklistsService.getInstance(token), []),
  );

  const searchParams = useSearchParams();
  const { sort, sortKey, sortDirection, onSortChange } = useTableSort({
    allowedKeys: BLACKLIST_SORT_KEYS,
  });

  // Rows with a toggle save in flight.
  const [updatingIds, setUpdatingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const markUpdating = (id: string, isUpdating: boolean) =>
    setUpdatingIds((current) => {
      const next = new Set(current);
      if (isUpdating) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });

  const { brand: adminBrand, organization: adminOrg } =
    useAdminOrgBrandParams();

  const scopeTranslate = useTranslations('ui.elementPlatformFields');

  const columns: TableColumn<ElementBlacklist>[] = [
    {
      header: elementCopy.columns.label,
      key: 'label',
      sortable: true,
      subtext: (blacklist: ElementBlacklist) => blacklist.description,
    },
    {
      className: 'font-mono text-sm',
      header: elementCopy.columns.key,
      key: 'key',
      sortable: true,
    },
    {
      header: elementCopy.columns.category,
      key: 'category',
      sortable: true,
      render: (blacklist: IElementBlacklist) => (
        <Badge variant="outline">
          {blacklist.category ?? elementCopy.columns.undefinedCategory}
        </Badge>
      ),
    },
    {
      header: scopeTranslate('scopeHeader'),
      key: 'isPlatformDefault',
      render: (blacklist: ElementBlacklist) => (
        <ElementScopeBadge
          isActive={blacklist.isActive}
          isPlatformDefault={blacklist.isPlatformDefault}
        />
      ),
    },
    {
      header: elementCopy.columns.default,
      key: 'isDefault',
      render: (blacklist: ElementBlacklist) => (
        <Checkbox
          name={`isDefault-${blacklist.id}`}
          isChecked={blacklist.isDefault}
          isDisabled={
            !blacklist.isActive ||
            updatingIds.has(blacklist.id) ||
            scope !== PageScope.SUPERADMIN
          }
          onChange={() => handleToggleDefault(blacklist)}
        />
      ),
    },
  ];

  const actions =
    scope === PageScope.SUPERADMIN
      ? [
          {
            icon: <Trash2 />,
            onClick: (blacklist: ElementBlacklist) => {
              openConfirm({
                ...elementCopy.confirmDelete(blacklist.label),
                isError: true,
                onConfirm: () => handleDelete(blacklist),
              });
            },
            tooltip: elementCopy.deleteAction,
          },
        ]
      : [];

  // Extract page from URL to use as dependency (triggers re-fetch when page changes)
  const currentPage = Number(searchParams.get('page')) || 1;

  // Cached per scope and page: coming back paints the rows and footer it
  // already has while they refresh, and another page, search or sort keeps
  // the current rows on screen while it loads.
  const scopeKey = [
    'admin',
    'blacklists',
    { adminBrand, adminOrg, scope },
  ] as const;
  const blacklistsQuery = usePagedAuthedQuery<
    BlacklistsService,
    ElementBlacklist
  >({
    keepPreviousDataWithin: scopeKey,
    queryFn: async (service, signal) => {
      const query: IQueryParams = {
        limit: ITEMS_PER_PAGE,
        page: currentPage,
        search: filters?.search || undefined,
        ...(sort ? { sort } : {}),
        type: filters?.type || undefined,
      };

      if (scope === PageScope.SUPERADMIN) {
        if (adminOrg) {
          query.organization = adminOrg;
        }
        if (adminBrand) {
          query.brand = adminBrand;
        }
      }

      try {
        const data = await service.findAllPage(query, signal);
        logger.info('GET /blacklists success', data.items);
        return data;
      } catch (error) {
        if (!signal.aborted) {
          logger.error('GET /blacklists failed', error);
        }
        throw error;
      }
    },
    queryKey: [
      ...scopeKey,
      {
        page: currentPage,
        search: filters?.search ?? '',
        type: filters?.type ?? '',
        sort: sort ?? null,
      },
    ],
    service: (token: string) => BlacklistsService.getInstance(token),
  });
  const blacklists = blacklistsQuery.data?.items ?? EMPTY_BLACKLISTS;
  const { errorUpdatedAt, isError, isFetching, isLoading } = blacklistsQuery;
  // Cancels a read that started before the change, and re-reads every
  // cached page, search and sort of this list.
  const refreshBlacklists = useRefreshScope(scopeKey);
  const isRefreshing = isFetching && !isLoading;

  useNotifyOnLoadError({
    errorUpdatedAt,
    hasError: isError,
    notify: () => notificationsService.error(elementCopy.loadFailed),
  });

  useListParentBridge({
    isLoading,
    isRefreshing,
    onLoadingChange,
    onRefresh,
    onRefreshingChange,
    refresh: refreshBlacklists,
  });

  const handleToggleDefault = async (blacklist: ElementBlacklist) => {
    markUpdating(blacklist.id, true);
    try {
      const service = await getBlacklistsService();
      await service.patch(blacklist.id, { isDefault: !blacklist.isDefault });
      notificationsService.success(elementCopy.updated);
      void refreshBlacklists();
    } catch (error) {
      logger.error('Failed to update blacklist', error);
      notificationsService.error(elementCopy.updateFailed);
    } finally {
      markUpdating(blacklist.id, false);
    }
  };

  const handleDelete = async (blacklist: ElementBlacklist) => {
    try {
      const service = await getBlacklistsService();
      await service.delete(blacklist.id);
      notificationsService.success(elementCopy.deleted);
      void refreshBlacklists();
    } catch (error) {
      logger.error('Failed to delete blacklist', error);
      notificationsService.error(elementCopy.deleteFailed);
    }
  };

  const saveBlacklist = useInlineRecordSave<Partial<ElementBlacklist>>({
    errorMessage: elementCopy.updateFailed,
    onSaved: () => {
      void refreshBlacklists();
    },
    save: async (id, patch) => (await getBlacklistsService()).patch(id, patch),
  });

  const isEditable = scope === PageScope.SUPERADMIN;

  const rowSidebar = createSummaryRowSidebar<ElementBlacklist>({
    getBadges: (blacklist) => (
      <>
        {blacklist.category ? (
          <Badge variant="outline">{blacklist.category}</Badge>
        ) : null}
        <ElementScopeBadge
          isActive={blacklist.isActive}
          isPlatformDefault={blacklist.isPlatformDefault}
        />
      </>
    ),
    getFacts: (blacklist) => [
      ...buildElementFacts(
        fieldsT,
        blacklist,
        isEditable ? (item, patch) => saveBlacklist(item.id, patch) : undefined,
      ),
      {
        editor: isEditable
          ? {
              ariaLabel: fieldsT('category'),
              kind: 'select',
              onSave: (category) =>
                saveBlacklist(blacklist.id, {
                  category: category as ElementBlacklist['category'],
                }),
              options: categoryOptions,
              value: blacklist.category,
            }
          : undefined,
        id: 'category',
        label: fieldsT('category'),
        value: blacklist.category,
      },
      {
        editor: isEditable
          ? {
              ariaLabel: fieldsT('default'),
              isChecked: blacklist.isDefault === true,
              kind: 'switch',
              onSave: (isDefault) => saveBlacklist(blacklist.id, { isDefault }),
            }
          : undefined,
        id: 'default',
        label: fieldsT('default'),
        value: blacklist.isDefault ? rowSidebarT('yes') : rowSidebarT('no'),
      },
    ],
    getId: (blacklist) => blacklist.id,
    getSubtitle: (blacklist) => blacklist.key,
    getTitle: (blacklist) => blacklist.label,
    kind: 'record',
  });

  return (
    <>
      <AppTable<ElementBlacklist>
        onSortChange={onSortChange}
        sortDirection={sortDirection}
        sortKey={sortKey}
        items={blacklists}
        columns={columns}
        actions={actions}
        isLoading={isLoading}
        getRowKey={(item) => item.id}
        rowSidebar={rowSidebar}
        emptyLabel={elementCopy.emptyLabel}
      />

      {scope === PageScope.SUPERADMIN && (
        <LazyModalBlacklist onConfirm={() => refreshBlacklists()} />
      )}

      <div className="mt-4">
        <AutoPagination
          showTotal
          totalLabel={elementCopy.totalLabel(
            blacklistsQuery.data?.totals.totalDocs ?? 0,
          )}
          totals={blacklistsQuery.data?.totals ?? EMPTY_PAGE_TOTALS}
        />
      </div>
    </>
  );
}

export default function BlacklistsList(
  props: Parameters<typeof BlacklistsListContent>[0],
) {
  return (
    <Suspense fallback={null}>
      <BlacklistsListContent {...props} />
    </Suspense>
  );
}
