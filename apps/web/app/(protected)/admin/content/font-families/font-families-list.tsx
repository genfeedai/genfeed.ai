'use client';

import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { ButtonVariant, ModalEnum, PageScope } from '@genfeedai/contracts';
import {
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import type {
  IFontFamily,
  IQueryParams,
} from '@genfeedai/contracts/interfaces';
import type { IElementContentProps } from '@genfeedai/contracts/interfaces/ui/elements-content.interface';
import { openModal } from '@helpers/ui/modal/modal.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { usePagedAuthedQuery } from '@hooks/auth/use-paged-authed-query/use-paged-authed-query';
import type { FontFamily } from '@models/elements/font-family.model';
import type { TableColumn } from '@props/ui/display/table.props';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { FontFamiliesService } from '@services/elements/font-families.service';
import SearchField from '@ui/content/search-field/SearchField';
import { normalizeElementKey } from '@ui/display/element-scope-badge/element-row-sidebar';
import { createSummaryRowSidebar } from '@ui/display/table/summary-row-sidebar';
import AppTable from '@ui/display/table/Table';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Button } from '@ui/primitives/button';
import { Plus, Trash2 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useCallback } from 'react';
import { useAdminOrgBrandParams } from '@/components/content/admin-filters/AdminOrgBrandUrlFilter';
import AdminScopeFilter from '@/components/content/admin-filters/AdminScopeFilter';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import { LazyElementCreateModal } from '@/components/lazy/modal/LazyModal';
import { useElementCopy } from '@/hooks/i18n/use-element-copy/use-element-copy';
import { useInlineRecordSave } from '@/hooks/ui/use-inline-record-save/use-inline-record-save';
import { useTableSort } from '@/hooks/ui/use-table-sort/use-table-sort';
import { useNotifyOnLoadError } from '@/hooks/utils/use-notify-on-load-error/use-notify-on-load-error';

const FONT_FAMILY_SORT_KEYS = ['label', 'key'];

const EMPTY_FONT_FAMILIES: FontFamily[] = [];

function FontFamiliesListContent({
  scope = PageScope.BRAND,
}: IElementContentProps) {
  const elementCopy = useElementCopy('fontFamily');
  const notificationsService = NotificationsService.getInstance();
  const fieldsT = useTranslations('ui.rowSidebar.fields');
  const { openConfirm } = useConfirmModal();

  const searchParams = useSearchParams();
  const searchT = useTranslations('common.adminSearch');
  const { search, setSearch } = useAdminSearchParam();
  const { sort, sortKey, sortDirection, onSortChange } = useTableSort({
    allowedKeys: FONT_FAMILY_SORT_KEYS,
  });
  const { brand: adminBrand, organization: adminOrg } =
    useAdminOrgBrandParams();

  const getFontFamiliesService = useAuthedService(
    useCallback((token: string) => FontFamiliesService.getInstance(token), []),
  );

  const columns: TableColumn<FontFamily>[] = [
    {
      header: elementCopy.columns.label,
      key: 'label',
      sortable: true,
      subtext: (fontFamily: FontFamily) => fontFamily.description,
    },
    {
      className: 'font-mono text-sm',
      header: elementCopy.columns.key,
      key: 'key',
      sortable: true,
    },
  ];

  const actions =
    scope === PageScope.SUPERADMIN
      ? [
          {
            icon: <Trash2 />,
            onClick: (fontFamily: FontFamily) => {
              openConfirm({
                ...elementCopy.confirmDelete(fontFamily.label),
                isError: true,
                onConfirm: () => handleDelete(fontFamily),
              });
            },
            tooltip: elementCopy.deleteAction,
          },
        ]
      : [];

  // Extract page from URL to use as dependency (triggers re-fetch when page changes)
  const currentPage = Number(searchParams.get('page')) || 1;

  // Cached per page, search, sort and scope: coming back to Font Families
  // paints the rows it already has while it refreshes, and paging keeps the
  // current rows on screen.
  const scopeFilter =
    scope === PageScope.SUPERADMIN
      ? {
          ...(adminOrg ? { organization: adminOrg } : {}),
          ...(adminBrand ? { brand: adminBrand } : {}),
        }
      : {};
  const scopeKey = ['admin', 'font-families', { scope, ...scopeFilter }];
  const fontFamiliesQuery = usePagedAuthedQuery({
    keepPreviousDataWithin: scopeKey,
    queryFn: async (service, signal) => {
      const query: IQueryParams = {
        limit: ITEMS_PER_PAGE,
        page: currentPage,
        ...(search ? { search } : {}),
        ...(sort ? { sort } : {}),
        ...scopeFilter,
      };
      try {
        const data = await service.findAllPage(query, signal);
        logger.info('GET /font-families success', data);
        return data;
      } catch (error) {
        if (!signal.aborted) {
          logger.error('GET /font-families failed', error);
        }
        throw error;
      }
    },
    queryKey: [...scopeKey, { page: currentPage, search, sort }],
    service: (token: string) => FontFamiliesService.getInstance(token),
  });
  const fontFamilies = fontFamiliesQuery.data?.items ?? EMPTY_FONT_FAMILIES;
  const { errorUpdatedAt, isError, isLoading, refetch } = fontFamiliesQuery;
  const isRefreshing = fontFamiliesQuery.isFetching && !isLoading;
  const findAllFontFamilies = useCallback(() => {
    void refetch();
  }, [refetch]);

  useNotifyOnLoadError({
    errorUpdatedAt,
    hasError: isError,
    notify: () => notificationsService.error(elementCopy.loadFailed),
  });

  const handleDelete = async (fontFamily: IFontFamily) => {
    try {
      const service = await getFontFamiliesService();
      await service.delete(fontFamily.id);
      notificationsService.success(elementCopy.deleted);
      findAllFontFamilies();
    } catch (error) {
      logger.error('Failed to delete font family', error);
      notificationsService.error(elementCopy.deleteFailed);
    }
  };

  const saveFontFamily = useInlineRecordSave<Partial<IFontFamily>>({
    errorMessage: elementCopy.updateFailed,
    onSaved: () => findAllFontFamilies(),
    save: async (id, patch) =>
      (await getFontFamiliesService()).patch(id, patch),
  });

  const isEditable = scope === PageScope.SUPERADMIN;

  const rowSidebar = createSummaryRowSidebar<FontFamily>({
    getFacts: (fontFamily) => [
      {
        editor: isEditable
          ? {
              ariaLabel: fieldsT('label'),
              isRequired: true,
              kind: 'text',
              onSave: (label) => saveFontFamily(fontFamily.id, { label }),
              value: fontFamily.label,
            }
          : undefined,
        id: 'label',
        label: fieldsT('label'),
        value: fontFamily.label,
      },
      {
        editor: isEditable
          ? {
              ariaLabel: fieldsT('key'),
              isRequired: true,
              kind: 'text',
              onSave: (key) =>
                saveFontFamily(fontFamily.id, {
                  key: normalizeElementKey(key),
                }),
              value: fontFamily.key,
            }
          : undefined,
        id: 'key',
        label: fieldsT('key'),
        value: fontFamily.key,
      },
      {
        editor: isEditable
          ? {
              ariaLabel: fieldsT('description'),
              isMultiline: true,
              kind: 'text',
              onSave: (description) =>
                saveFontFamily(fontFamily.id, { description }),
              placeholder: '-',
              value: fontFamily.description,
            }
          : undefined,
        id: 'description',
        label: fieldsT('description'),
        value: fontFamily.description,
      },
    ],
    getId: (fontFamily) => fontFamily.id,
    getSubtitle: (fontFamily) => fontFamily.key,
    getTitle: (fontFamily) => fontFamily.label,
    kind: 'record',
  });

  return (
    <AdminPageShell
      title={elementCopy.titlePlural}
      search={
        <SearchField
          ariaLabel={searchT('fontFamilies')}
          onSearch={setSearch}
          placeholder={searchT('fontFamilies')}
          value={search}
        >
          {scope === PageScope.SUPERADMIN ? (
            <AdminScopeFilter isAttached />
          ) : null}
        </SearchField>
      }
      onRefresh={() => findAllFontFamilies()}
      isRefreshing={isRefreshing}
      primaryAction={
        scope === PageScope.SUPERADMIN ? (
          <Button
            label={elementCopy.title}
            icon={<Plus />}
            variant={ButtonVariant.DEFAULT}
            onClick={() => openModal(ModalEnum.FONT_FAMILY)}
          />
        ) : undefined
      }
    >
      <AppTable<FontFamily>
        items={fontFamilies}
        columns={columns}
        actions={actions}
        isLoading={isLoading}
        onSortChange={onSortChange}
        sortDirection={sortDirection}
        sortKey={sortKey}
        getRowKey={(item) => item.id}
        rowSidebar={rowSidebar}
        emptyLabel={elementCopy.emptyLabel}
      />

      {scope === PageScope.SUPERADMIN && (
        <LazyElementCreateModal
          modalId={ModalEnum.FONT_FAMILY}
          onConfirm={() => findAllFontFamilies()}
        />
      )}

      <div className="mt-4">
        <AutoPagination
          showTotal
          totalLabel={elementCopy.totalLabel(
            fontFamiliesQuery.data?.totals.totalDocs ?? 0,
          )}
          totals={fontFamiliesQuery.data?.totals ?? EMPTY_PAGE_TOTALS}
        />
      </div>
    </AdminPageShell>
  );
}

export default function FontFamiliesList(
  props: Parameters<typeof FontFamiliesListContent>[0],
) {
  return (
    <Suspense fallback={null}>
      <FontFamiliesListContent {...props} />
    </Suspense>
  );
}
