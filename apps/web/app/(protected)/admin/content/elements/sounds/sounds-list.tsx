import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { PageScope } from '@genfeedai/contracts';
import {
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import type { IQueryParams, ISound } from '@genfeedai/contracts/interfaces';
import type { IElementContentProps } from '@genfeedai/contracts/interfaces/ui/elements-content.interface';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { usePagedAuthedQuery } from '@hooks/auth/use-paged-authed-query/use-paged-authed-query';
import { useRefreshScope } from '@hooks/auth/use-refresh-scope/use-refresh-scope';
import type { Sound } from '@models/ingredients/sound.model';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { SoundsService } from '@services/elements/sounds.service';
import ElementScopeBadge from '@ui/display/element-scope-badge/ElementScopeBadge';
import { normalizeElementKey } from '@ui/display/element-scope-badge/element-row-sidebar';
import { createSummaryRowSidebar } from '@ui/display/table/summary-row-sidebar';
import AppTable from '@ui/display/table/Table';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Trash2 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useCallback, useState } from 'react';
import { useAdminOrgBrandParams } from '@/components/content/admin-filters/AdminOrgBrandUrlFilter';
import { useElementCopy } from '@/hooks/i18n/use-element-copy/use-element-copy';
import { useInlineRecordSave } from '@/hooks/ui/use-inline-record-save/use-inline-record-save';
import { useListParentBridge } from '@/hooks/ui/use-list-parent-bridge/use-list-parent-bridge';
import { useTableSort } from '@/hooks/ui/use-table-sort/use-table-sort';
import { useNotifyOnLoadError } from '@/hooks/utils/use-notify-on-load-error/use-notify-on-load-error';

import { buildSoundsColumns } from './sounds-list-columns.helpers';
import SoundsListModals from './sounds-list-modals';

const EMPTY_SOUNDS: Sound[] = [];

const SOUND_SORT_KEYS = ['label', 'key', 'sortOrder'];

function SoundsListContent({
  filters,
  scope = PageScope.BRAND,
  onLoadingChange,
  onRefreshingChange,
  onRefresh,
}: IElementContentProps) {
  const elementCopy = useElementCopy('sound');
  const notificationsService = NotificationsService.getInstance();
  const rowSidebarT = useTranslations('ui.rowSidebar');
  const fieldsT = useTranslations('ui.rowSidebar.fields');
  const { openConfirm } = useConfirmModal();

  const getSoundsService = useAuthedService(
    useCallback((token: string) => SoundsService.getInstance(token), []),
  );

  const searchParams = useSearchParams();
  const { sort, sortKey, sortDirection, onSortChange } = useTableSort({
    allowedKeys: SOUND_SORT_KEYS,
  });

  // Rows with a toggle save in flight.
  const [updatingIds, setUpdatingIds] = useState<Set<string>>(() => new Set());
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

  // Extract page from URL to use as dependency (triggers re-fetch when page changes)
  const currentPage = Number(searchParams.get('page')) || 1;

  // Cached per scope and page: coming back paints the rows and footer it
  // already has while they refresh, and another page, search or sort keeps
  // the current rows on screen while it loads.
  const scopeKey = [
    'admin',
    'sounds',
    { adminBrand, adminOrg, scope },
  ] as const;
  const soundsQuery = usePagedAuthedQuery<SoundsService, Sound>({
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
        logger.info('GET /sounds success', data.items);
        return data;
      } catch (error) {
        if (!signal.aborted) {
          logger.error('GET /sounds failed', error);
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
    service: (token: string) => SoundsService.getInstance(token),
  });
  const sounds = soundsQuery.data?.items ?? EMPTY_SOUNDS;
  const { errorUpdatedAt, isError, isFetching, isLoading } = soundsQuery;
  // Cancels a read that started before the change, and re-reads every
  // cached page, search and sort of this list.
  const refreshSounds = useRefreshScope(scopeKey);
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
    refresh: refreshSounds,
  });

  const handleToggleActive = async (sound: Sound) => {
    markUpdating(sound.id, true);
    try {
      const service = await getSoundsService();
      await service.patch(sound.id, { isActive: !sound.isActive });
      notificationsService.success(elementCopy.updated);
      void refreshSounds();
    } catch (error) {
      logger.error('Failed to update sound', error);
      notificationsService.error(elementCopy.updateFailed);
    } finally {
      markUpdating(sound.id, false);
    }
  };

  const handleToggleDefault = async (sound: Sound) => {
    markUpdating(sound.id, true);
    try {
      const service = await getSoundsService();
      await service.patch(sound.id, { isDefault: !sound.isDefault });
      notificationsService.success(elementCopy.updated);
      void refreshSounds();
    } catch (error) {
      logger.error('Failed to update sound', error);
      notificationsService.error(elementCopy.updateFailed);
    } finally {
      markUpdating(sound.id, false);
    }
  };

  const handleDelete = async (sound: Sound) => {
    try {
      const service = await getSoundsService();
      await service.delete(sound.id);
      notificationsService.success(elementCopy.deleted);
      void refreshSounds();
    } catch (error) {
      logger.error('Failed to delete sound', error);
      notificationsService.error(elementCopy.deleteFailed);
    }
  };

  const scopeTranslate = useTranslations('ui.elementPlatformFields');
  const columns = buildSoundsColumns({
    columnLabels: elementCopy.columns,
    updatingIds,
    scope,
    onToggleActive: handleToggleActive,
    onToggleDefault: handleToggleDefault,
    scopeLabel: scopeTranslate('scopeHeader'),
    sortOrderLabel: scopeTranslate('sortOrderLabel'),
  });

  const actions =
    scope === PageScope.SUPERADMIN
      ? [
          {
            icon: <Trash2 />,
            onClick: (sound: Sound) => {
              openConfirm({
                ...elementCopy.confirmDelete(sound.label),
                isError: true,
                onConfirm: () => handleDelete(sound),
              });
            },
            tooltip: elementCopy.deleteAction,
          },
        ]
      : [];

  const saveSound = useInlineRecordSave<Partial<Sound> & { key?: string }>({
    errorMessage: elementCopy.updateFailed,
    onSaved: () => {
      void refreshSounds();
    },
    save: async (id, patch) => (await getSoundsService()).patch(id, patch),
  });

  const isEditable = scope === PageScope.SUPERADMIN;

  const rowSidebar = createSummaryRowSidebar<Sound>({
    getBadges: (sound) => (
      <ElementScopeBadge
        isActive={sound.isActive}
        isPlatformDefault={sound.isPlatformDefault}
      />
    ),
    getFacts: (sound) => [
      {
        editor: isEditable
          ? {
              ariaLabel: fieldsT('label'),
              isRequired: true,
              kind: 'text',
              onSave: (label) => saveSound(sound.id, { label }),
              value: sound.label,
            }
          : undefined,
        id: 'label',
        label: fieldsT('label'),
        value: sound.label,
      },
      {
        editor: isEditable
          ? {
              ariaLabel: fieldsT('key'),
              isRequired: true,
              kind: 'text',
              onSave: (key) =>
                saveSound(sound.id, { key: normalizeElementKey(key) }),
              value: (sound as ISound).key,
            }
          : undefined,
        id: 'key',
        label: fieldsT('key'),
        value: (sound as ISound).key,
      },
      {
        editor: isEditable
          ? {
              ariaLabel: fieldsT('description'),
              isMultiline: true,
              kind: 'text',
              onSave: (description) => saveSound(sound.id, { description }),
              placeholder: '-',
              value: sound.description,
            }
          : undefined,
        id: 'description',
        label: fieldsT('description'),
        value: sound.description,
      },
      { id: 'category', label: fieldsT('category'), value: sound.category },
      {
        editor: isEditable
          ? {
              ariaLabel: fieldsT('sortOrder'),
              kind: 'number',
              onSave: (sortOrder) => saveSound(sound.id, { sortOrder }),
              value: sound.sortOrder ?? 0,
            }
          : undefined,
        id: 'sortOrder',
        label: fieldsT('sortOrder'),
        value: sound.sortOrder ?? 0,
      },
      {
        editor: isEditable
          ? {
              ariaLabel: fieldsT('default'),
              isChecked: sound.isDefault === true,
              kind: 'switch',
              onSave: (isDefault) => saveSound(sound.id, { isDefault }),
            }
          : undefined,
        id: 'default',
        label: fieldsT('default'),
        value: sound.isDefault ? rowSidebarT('yes') : rowSidebarT('no'),
      },
    ],
    getId: (sound) => sound.id,
    getSubtitle: (sound) => (sound as ISound).key,
    getTitle: (sound) => sound.label ?? (sound as ISound).key ?? sound.id,
    kind: 'record',
  });

  return (
    <>
      <AppTable<Sound>
        onSortChange={onSortChange}
        sortDirection={sortDirection}
        sortKey={sortKey}
        items={sounds}
        columns={columns}
        actions={actions}
        isLoading={isLoading}
        getRowKey={(item) => item.id}
        rowSidebar={rowSidebar}
        emptyLabel={elementCopy.emptyLabel}
      />

      <SoundsListModals
        scope={scope}
        onConfirm={() => {
          void refreshSounds();
        }}
      />

      <div className="mt-4">
        <AutoPagination
          showTotal
          totalLabel={elementCopy.totalLabel(
            soundsQuery.data?.totals.totalDocs ?? 0,
          )}
          totals={soundsQuery.data?.totals ?? EMPTY_PAGE_TOTALS}
        />
      </div>
    </>
  );
}

export default function SoundsList(
  props: Parameters<typeof SoundsListContent>[0],
) {
  return (
    <Suspense fallback={null}>
      <SoundsListContent {...props} />
    </Suspense>
  );
}
