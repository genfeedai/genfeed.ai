'use client';
import { AppAssetCatalogBoundary } from '@app-i18n/AppGlobalModalIntlBoundary';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  useBrandCreateModal,
  useConfirmModal,
} from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { ButtonVariant, MemberRole } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createBrandAppRoute,
  EMPTY_PAGE_TOTALS,
} from '@genfeedai/contracts/constants';
import type { IQueryParams } from '@genfeedai/contracts/interfaces';
import {
  formatApiDate,
  getTrailingUtcDays,
} from '@helpers/utils/date-range.util';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import type { Brand } from '@models/organization/brand.model';
import type {
  TableRowLink,
  TableRowSidebar,
} from '@props/ui/display/table.props';
import { AnalyticsService } from '@services/analytics/analytics.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { BrandsService } from '@services/social/brands.service';
import { useQuery } from '@tanstack/react-query';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import AppTable from '@ui/display/table/Table';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import {
  ArrowRightLeft,
  Building2,
  ExternalLink,
  Plus,
  Trash2,
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import BrandSidebarPanel from '@/features/brands/sidebar-panel/BrandSidebarPanel';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';
import { useCanReadBrandData } from '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand';
import { useTableSort } from '@/hooks/ui/use-table-sort/use-table-sort';
import type { BlockedCharacter } from '@/props/characters/characters-page.props';
import { readBlockedCharacters } from './blocked-characters.util';
import { buildBrandColumns } from './brand-columns';
import BrandDeleteBlockedDialog from './brand-delete-blocked-dialog';
import { describeBrandDeleteFailure } from './brand-delete-failure.util';
import BrandMoveDialog from './brand-move-dialog';
import { useBrandMoveDestinations } from './use-brand-move-destinations';

const ITEMS_PER_PAGE = 20;

// The platforms and the performance numbers are assembled from linked
// credentials and analytics, which the brands API cannot order by.
const BRAND_SORT_KEYS = ['label'];

// The numbers beside each brand cover the last 30 UTC days, the longest
// window the analytics brand list reads in one request for every brand.
const STATS_PERIOD_DAYS = 30;
// Most brands the analytics list returns in one page; a brand past it shows "-".
const STATS_PAGE_SIZE = 100;

function BrandsListContent() {
  const translateText = useTranslations('pages.organizationSettings.brands');
  const translateTotal = useTranslations('ui.listTotals');
  const translateSearch = useTranslations('common.listSearch');
  const { search, setSearch } = useAdminSearchParam();

  const { organizationId, refreshBrands } = useBrand();
  const { openBrandCreateModal } = useBrandCreateModal();
  const { openConfirm } = useConfirmModal();
  const { orgSlug } = useOrgUrl();
  const { push } = useRouter();
  const notificationsService = NotificationsService.getInstance();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString() ?? '';
  const parsedSearchParams = useMemo(
    () => new URLSearchParams(searchParamsString),
    [searchParamsString],
  );
  const currentPage = Number(parsedSearchParams.get('page')) || 1;
  const { sort, sortKey, sortDirection, onSortChange } = useTableSort({
    allowedKeys: BRAND_SORT_KEYS,
  });

  // The brand name and the "Open settings" action go to the brand settings
  // page — the real home for identity, voice, publishing and agent defaults.
  // A click anywhere else on the row opens the brand overview in the right
  // context sidebar; the checkbox only selects.
  const openBrandSettings = useCallback(
    (brand: Brand) => {
      if (!orgSlug || !brand.slug) {
        notificationsService.error('Brand settings are unavailable');
        return;
      }

      push(
        createBrandAppRoute(orgSlug, brand.slug, APP_ROUTES.SETTINGS.PROFILE),
      );
    },
    [notificationsService, orgSlug, push],
  );

  // A brand missing an org or its own slug has no settings URL; that row stays
  // non-navigable and the row action reports why.
  const getBrandLink = useCallback(
    (brand: Brand): TableRowLink | undefined =>
      orgSlug && brand.slug
        ? {
            href: createBrandAppRoute(
              orgSlug,
              brand.slug,
              APP_ROUTES.SETTINGS.PROFILE,
            ),
            label: `Open ${brand.label} settings`,
          }
        : undefined,
    [orgSlug],
  );

  const getBrandsService = useAuthedService((token: string) =>
    BrandsService.getInstance(token),
  );

  const {
    data: brandsPage,
    isLoading,
    error: brandsError,
    isFetching: isRefreshing,
    refetch,
  } = useQuery({
    queryKey: ['brands', organizationId, currentPage, sort, search],
    queryFn: async ({ signal }) => {
      if (!organizationId) {
        return null;
      }

      const query: IQueryParams = {
        limit: ITEMS_PER_PAGE,
        organizationId,
        page: currentPage,
        ...(search ? { search } : {}),
        ...(sort ? { sort } : {}),
      };

      const service = await getBrandsService();
      const data = await service.findAllPage(query, signal);
      logger.info('GET /brands success', data);
      return data;
    },
    enabled: !!organizationId,
  });

  const brands = brandsPage?.items;

  const getAnalyticsService = useAuthedService((token: string) =>
    AnalyticsService.getInstance(token),
  );
  // One read for every brand of the organization, joined to the page by id,
  // so the table needs no per-row request. A failed read leaves the numbers
  // as "-" and the brand list itself unaffected.
  const canReadBrandData = useCanReadBrandData();
  const { data: statsPage, refetch: refetchStats } = useQuery({
    queryKey: ['brands-performance', organizationId],
    queryFn: async ({ signal }) => {
      const { endDate, startDate } = getTrailingUtcDays(STATS_PERIOD_DAYS);
      const service = await getAnalyticsService();
      return service.getBrandsWithStats(
        {
          endDate: formatApiDate(endDate),
          limit: STATS_PAGE_SIZE,
          organizationId: organizationId ?? undefined,
          startDate: formatApiDate(startDate),
        },
        signal,
      );
    },
    enabled: canReadBrandData && !!organizationId,
  });
  const statsByBrandId = useMemo(
    () => new Map((statsPage?.data ?? []).map((stats) => [stats.id, stats])),
    [statsPage],
  );

  const translate = useTranslations('pages.settings.brandMove');
  const role = useUserRole();
  const { destinations, isSuperAdmin } =
    useBrandMoveDestinations(organizationId);
  const hasElevatedRole =
    role === MemberRole.OWNER || role === MemberRole.ADMIN;
  // UI convenience only: the API requires owner/admin in both organizations.
  const canMoveBrands =
    isSuperAdmin || (hasElevatedRole && destinations.length > 0);

  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (brandsError) {
      logger.error('Failed to load brands', brandsError);
      notificationsService.error('Failed to load brands');
    }
  }, [brandsError, notificationsService]);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [brandsToMove, setBrandsToMove] = useState<Brand[]>([]);

  // Selection is per page: ids picked on another page aren't in `selectedBrands`.
  useResetOnChange([currentPage], () => {
    setSelectedIds([]);
  });

  const [blocked, setBlocked] = useState<{
    brand: Brand;
    characters: BlockedCharacter[];
  } | null>(null);

  // Table and brand switcher together, so a change made here (or a move
  // into this organization from elsewhere) shows everywhere at once.
  const refresh = useCallback(async () => {
    await Promise.all([refetch(), refetchStats(), refreshBrands()]);
  }, [refetch, refetchStats, refreshBrands]);

  const handleMoved = useCallback(async () => {
    setSelectedIds([]);
    await refresh();
  }, [refresh]);

  // The page only knows the org's full brand count when everything fits on
  // the first unfiltered page; otherwise the "keep one brand" check is left
  // to the API.
  const sourceBrandCount =
    !search && currentPage === 1 && (brands?.length ?? 0) < ITEMS_PER_PAGE
      ? brands?.length
      : undefined;

  const selectedBrands = useMemo(
    () => (brands ?? []).filter((brand) => selectedIds.includes(brand.id)),
    [brands, selectedIds],
  );

  const handleDelete = useCallback(
    async (brand: Brand) => {
      try {
        const service = await getBrandsService();
        await service.delete(brand.id);
        logger.info(`DELETE /brands/${brand.id} success`);
        notificationsService.success('Brand deleted successfully');
        await refresh();
      } catch (error) {
        const characters = readBlockedCharacters(error);
        const failure = describeBrandDeleteFailure(error);
        logger.error('Failed to delete brand', {
          error,
          reportToSentry: !failure.isExpected && characters.length === 0,
        });
        if (characters.length > 0) {
          setBlocked({ brand, characters });
          return;
        }
        notificationsService.error(failure.message);
      }
    },
    [getBrandsService, notificationsService, refresh],
  );

  const columns = useMemo(
    () =>
      buildBrandColumns({
        statsByBrandId,
        translateText: (key) => translateText(key),
      }),
    [statsByBrandId, translateText],
  );

  const rowSidebar = useMemo<TableRowSidebar<Brand>>(
    () => ({
      getId: (brand) => brand.id,
      getSubtitle: (brand) => (brand.slug ? `@${brand.slug}` : undefined),
      getTitle: (brand) => brand.label,
      kind: 'brand',
      render: (brand) => (
        <AppAssetCatalogBoundary>
          <BrandSidebarPanel brand={brand} onChange={() => void refresh()} />
        </AppAssetCatalogBoundary>
      ),
    }),
    [refresh],
  );

  const actions = useMemo(
    () => [
      {
        icon: <ExternalLink className="size-3.5" />,
        onClick: openBrandSettings,
        tooltip: translateText('openSettings'),
      },
      ...(canMoveBrands
        ? [
            {
              icon: <ArrowRightLeft className="size-3.5" />,
              onClick: (brand: Brand) => setBrandsToMove([brand]),
              tooltip: translate('rowAction'),
            },
          ]
        : []),
      {
        icon: <Trash2 className="size-3.5" />,
        onClick: (brand: Brand) => {
          openConfirm({
            confirmLabel: 'Delete',
            isError: true,
            label: translateText('deleteBrand'),
            message: `Are you sure you want to delete "${brand.label}"? This action cannot be undone.`,
            onConfirm: () => handleDelete(brand),
          });
        },
        tooltip: translateText('delete'),
      },
    ],
    [
      canMoveBrands,
      handleDelete,
      openBrandSettings,
      openConfirm,
      translate,
      translateText,
    ],
  );

  return (
    <Container
      label={translateText('brands')}
      icon={Building2}
      leading={
        <SearchField
          ariaLabel={translateSearch('brands')}
          onSearch={setSearch}
          placeholder={translateSearch('brands')}
          value={search}
        />
      }
      refresh={
        <ButtonRefresh
          isRefreshing={isRefreshing}
          onClick={() => void refresh()}
        />
      }
      right={
        <SubbarControls
          secondaryActions={
            canMoveBrands && selectedBrands.length > 0 ? (
              <Button
                variant={ButtonVariant.SECONDARY}
                icon={<ArrowRightLeft />}
                label={translate('moveSelected', {
                  count: selectedBrands.length,
                })}
                onClick={() => setBrandsToMove(selectedBrands)}
              />
            ) : null
          }
          primaryAction={
            <Button
              variant={ButtonVariant.DEFAULT}
              icon={<Plus />}
              label={translateText('addBrand')}
              onClick={() => openBrandCreateModal(() => void refresh())}
            />
          }
        />
      }
    >
      <AppTable<Brand>
        actions={actions}
        columns={columns}
        onSortChange={onSortChange}
        sortDirection={sortDirection}
        sortKey={sortKey}
        emptyLabel={
          search
            ? translateText('noMatchingBrands')
            : translateText('noBrandsYet')
        }
        emptyState={
          search ? (
            <EmptyState
              title={translateText('noMatchingBrands')}
              icon={Building2}
            />
          ) : (
            <EmptyState
              title={translateText('noBrandsYet')}
              icon={Building2}
              action={{
                label: translateText('addBrand'),
                onClick: () => openBrandCreateModal(() => void refresh()),
                variant: ButtonVariant.DEFAULT,
              }}
            />
          )
        }
        getItemId={(brand) => brand.id}
        getRowKey={(brand) => brand.id}
        getRowLink={getBrandLink}
        isLoading={isLoading}
        items={brands || []}
        rowSidebar={rowSidebar}
        onSelectionChange={setSelectedIds}
        selectable={canMoveBrands}
        selectedIds={selectedIds}
      />

      <div className="mt-4">
        <AutoPagination
          showTotal
          totalLabel={translateTotal('brands', {
            count: brandsPage?.total ?? 0,
          })}
          totals={
            brandsPage
              ? {
                  totalDocs: brandsPage.total,
                  totalPages: brandsPage.totalPages,
                }
              : EMPTY_PAGE_TOTALS
          }
        />
      </div>

      {brandsToMove.length > 0 && organizationId ? (
        <BrandMoveDialog
          brands={brandsToMove}
          onClose={() => setBrandsToMove([])}
          onMoved={handleMoved}
          sourceBrandCount={sourceBrandCount}
          sourceOrganizationId={organizationId}
        />
      ) : null}

      <BrandDeleteBlockedDialog
        brandLabel={blocked?.brand.label ?? ''}
        brandSlug={blocked?.brand.slug}
        characters={blocked?.characters ?? []}
        onClose={() => setBlocked(null)}
        orgSlug={orgSlug}
      />
    </Container>
  );
}

export default function BrandsList() {
  return (
    <Suspense fallback={null}>
      <BrandsListContent />
    </Suspense>
  );
}
