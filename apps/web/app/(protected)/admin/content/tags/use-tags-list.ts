import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import {
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import type {
  ContentScope,
  IPaginatedResponse,
  IQueryParams,
  ITag,
} from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useScopedQuery } from '@hooks/data/use-scoped-query/use-scoped-query';
import { TagsService } from '@services/content/tags.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useAdminOrgBrandParams } from '@/components/content/admin-filters/AdminOrgBrandUrlFilter';
import type { TagsListProps } from '@/features/admin/props/tags-list.props';
import { useInlineRecordSave } from '@/hooks/ui/use-inline-record-save/use-inline-record-save';
import { useTableSort } from '@/hooks/ui/use-table-sort/use-table-sort';

const SUPERADMIN: ContentScope = 'superadmin';
const ORGANIZATION: ContentScope = 'organization';

/** The columns the tags API can order by; Organization and Account are relations. */
const TAG_SORT_KEYS = ['label', 'key', 'category', 'isActive'];

/**
 * The toolbar's order as the API's `field: direction`. The sort menu already
 * sends that form; a bare field name keeps its old direction (newest first,
 * otherwise ascending).
 */
function toolbarSortParam(sort: string | undefined): string | undefined {
  if (!sort) return undefined;
  if (sort.includes(':')) return sort;
  return `${sort}: ${sort === 'createdAt' ? '-1' : '1'}`;
}

function isGlobalTag(tag: ITag): boolean {
  return !tag.organization && !tag.user;
}

export function useTagsList({
  scope,
  filter,
  externalFilters,
  refreshTrigger,
}: TagsListProps) {
  const translate = useTranslations('pages.adminContent.tags');
  const { brandId, organizationId } = useBrand();

  const getTagsService = useAuthedService((token: string) =>
    TagsService.getInstance(token),
  );

  const notificationsService = NotificationsService.getInstance();

  const { openConfirm } = useConfirmModal();

  const { replace } = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();
  const currentPage = Number(searchParams.get('page')) || 1;

  const { brand: adminBrand, organization: adminOrg } =
    useAdminOrgBrandParams();
  const tableSort = useTableSort({ allowedKeys: TAG_SORT_KEYS });

  const filters = externalFilters ?? {
    format: '',
    model: '',
    provider: '',
    search: '',
    sort: 'createdAt',
    status: '',
    type: '',
  };
  // A clicked column header wins over the toolbar's sort menu.
  const sort = tableSort.sort ?? toolbarSortParam(filters.sort);

  const tagsQueryKey = useMemo(
    () => [
      'tags',
      organizationId,
      brandId,
      scope,
      refreshTrigger,
      filter,
      sort,
      filters.search,
      filters.type,
      adminOrg,
      adminBrand,
      currentPage,
    ],
    [
      organizationId,
      brandId,
      scope,
      refreshTrigger,
      filter,
      sort,
      filters.search,
      filters.type,
      adminOrg,
      adminBrand,
      currentPage,
    ],
  );

  const queryClient = useQueryClient();

  const {
    data: tagsPage,
    isLoading,
    isFetching,
    error: tagsError,
    refetch: refresh,
  } = useScopedQuery({
    queryKey: tagsQueryKey,
    queryFn: async ({ signal }) => {
      if (scope === ORGANIZATION && !organizationId) {
        return null;
      }

      const url = 'GET /tags';

      const query: IQueryParams = {
        limit: ITEMS_PER_PAGE,
        page: currentPage,
      };
      query.isActive = true;

      if (filters.search) {
        query.search = filters.search;
      }
      if (filters.type) {
        query.category = filters.type;
      }
      if (sort) {
        query.sort = sort;
      }

      if (scope === SUPERADMIN) {
        if (adminOrg) {
          query.organization = adminOrg;
        }
        if (adminBrand) {
          query.brand = adminBrand;
        }
      } else {
        if (!organizationId) {
          return null;
        }
        query.organization = organizationId;
        if (brandId) {
          query.brand = brandId;
        }
      }

      const service = await getTagsService();
      const data = await service.findAllPage(query, signal);

      logger.info(`${url} success`, data);
      return data;
    },
    enabled: scope === SUPERADMIN || scope === ORGANIZATION,
    isReady: scope === SUPERADMIN || !!organizationId,
  });

  // A different search, category, sort, tab or org/brand scope starts over at
  // page 1; the first render keeps whatever page the URL already carries.
  const filterSignature = [
    filter,
    filters.search,
    filters.sort,
    filters.type,
    adminOrg,
    adminBrand,
  ].join('|');
  const previousFilterSignatureRef = useRef(filterSignature);

  // use-effect-audit: ignore redirects the route in the router
  useEffect(() => {
    if (previousFilterSignatureRef.current === filterSignature) return;
    previousFilterSignatureRef.current = filterSignature;

    const params = new URLSearchParams(searchParamsString);
    if (!params.has('page')) return;
    params.delete('page');
    const queryString = params.toString();
    replace(queryString ? `${pathname}?${queryString}` : pathname, {
      scroll: false,
    });
  }, [filterSignature, pathname, replace, searchParamsString]);

  const tags = tagsPage?.items;
  const isRefreshing = isFetching;

  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (tagsError) {
      logger.error('Failed to load tags', tagsError);
      notificationsService.error(translate('notifications.loadFailed'));
    }
  }, [tagsError, notificationsService, translate]);

  const filteredAndSortedTags = (tags ?? []).filter((t) => {
    switch (filter) {
      case 'default':
        if (t.organization || t.user) return false;
        break;
      case 'organization':
        if (!t.organization) return false;
        break;
      case 'account':
        if (!t.user) return false;
        break;
    }
    return true;
  });

  const handleToggleActive = useCallback(
    async (tag: ITag) => {
      const newValue = tag.isActive === false;
      try {
        const service = await getTagsService();
        await service.patch(tag.id, { isActive: newValue });
        notificationsService.success(
          translate(
            newValue ? 'notifications.activated' : 'notifications.deactivated',
          ),
        );
        queryClient.setQueryData<IPaginatedResponse<ITag> | null>(
          tagsQueryKey,
          (current) =>
            current
              ? {
                  ...current,
                  items: current.items.map((item) =>
                    item.id === tag.id ? { ...item, isActive: newValue } : item,
                  ),
                }
              : current,
        );
      } catch (error) {
        logger.error('Failed to update tag status', error);
        notificationsService.error(translate('notifications.statusFailed'));
      }
    },
    [
      getTagsService,
      notificationsService,
      queryClient,
      tagsQueryKey,
      translate,
    ],
  );

  const canEditTag = useCallback(
    (tag: ITag): boolean => {
      if (isGlobalTag(tag)) return false;
      if (tag.organization && tag.organization.id !== organizationId)
        return false;
      return true;
    },
    [organizationId],
  );

  const saveTag = useInlineRecordSave<Partial<ITag>>({
    errorMessage: translate('notifications.updateFailed'),
    onSaved: refresh,
    save: async (id, patch) => (await getTagsService()).patch(id, patch),
  });

  const handleDeleteTag = useCallback(
    async (tag: ITag) => {
      const url = `DELETE /tags/${tag.id}`;
      try {
        const service = await getTagsService();
        const data = await service.delete(tag.id);
        logger.info(`${url} success`, data);
        notificationsService.success(translate('notifications.deleted'));
        await refresh();
      } catch (error) {
        logger.error('Failed to delete tag', error);
        notificationsService.error(translate('notifications.deleteFailed'));
      }
    },
    [getTagsService, notificationsService, refresh, translate],
  );

  const openDeleteConfirm = useCallback(
    (tag: ITag) => {
      openConfirm({
        confirmLabel: translate('actions.delete'),
        isError: true,
        label: translate('confirmDelete.title'),
        message: translate('confirmDelete.message', { label: tag.label }),
        onConfirm: () => handleDeleteTag(tag),
      });
    },
    [openConfirm, handleDeleteTag, translate],
  );

  return {
    adminBrand,
    adminOrg,
    canEditTag,
    filteredAndSortedTags,
    pageTotals: tagsPage
      ? { totalDocs: tagsPage.total, totalPages: tagsPage.totalPages }
      : EMPTY_PAGE_TOTALS,
    handleDeleteTag,
    handleToggleActive,
    isLoading,
    isRefreshing,
    onSortChange: tableSort.onSortChange,
    openDeleteConfirm,
    refresh,
    saveTag,
    scope,
    sortDirection: tableSort.sortDirection,
    sortKey: tableSort.sortKey,
  };
}
