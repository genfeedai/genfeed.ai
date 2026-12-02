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
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import type { Brand } from '@models/organization/brand.model';
import type {
  TableRowLink,
  TableRowSidebar,
} from '@props/ui/display/table.props';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { BrandsService } from '@services/social/brands.service';
import { useQuery } from '@tanstack/react-query';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import ConnectedAccountStack from '@ui/display/connected-account/ConnectedAccountStack';
import AppTable from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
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
import BrandSidebarPanel from '@/features/brands/sidebar-panel/BrandSidebarPanel';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';
import { useTableSort } from '@/hooks/ui/use-table-sort/use-table-sort';
import type { BlockedCharacter } from '@/props/characters/characters-page.props';
import { readBlockedCharacters } from './blocked-characters.util';
import BrandDeleteBlockedDialog from './brand-delete-blocked-dialog';
import { describeBrandDeleteFailure } from './brand-delete-failure.util';
import BrandMoveDialog from './brand-move-dialog';
import { useBrandMoveDestinations } from './use-brand-move-destinations';

const ITEMS_PER_PAGE = 20;

// Platforms is assembled from linked credentials, which the API cannot order by.
const BRAND_SORT_KEYS = ['label', 'slug', 'createdAt'];

function BrandsListContent() {
  const translateText = useTranslations('pages.organizationSettings.brands');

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
    queryKey: ['brands', organizationId, currentPage, sort],
    queryFn: async ({ signal }) => {
      if (!organizationId) {
        return null;
      }

      const query: IQueryParams = {
        limit: ITEMS_PER_PAGE,
        organizationId,
        page: currentPage,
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

  const translate = useTranslations('common.settings.brandMove');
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
    await Promise.all([refetch(), refreshBrands()]);
  }, [refetch, refreshBrands]);

  const handleMoved = useCallback(async () => {
    setSelectedIds([]);
    await refresh();
  }, [refresh]);

  // The page only knows the org's full brand count when everything fits on
  // the first page; otherwise the "keep one brand" check is left to the API.
  const sourceBrandCount =
    currentPage === 1 && (brands?.length ?? 0) < ITEMS_PER_PAGE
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
    () => [
      {
        header: translateText('brand'),
        key: 'label',
        sortable: true,
        // The table links this name to the brand settings page (`getRowLink`).
        render: (brand: Brand) => (
          <div className="flex items-center gap-2.5">
            <BrandAvatar
              alt={brand.label}
              name={brand.label}
              size="sm"
              src={brand.logoUrl}
            />
            <span className="font-medium">{brand.label}</span>
          </div>
        ),
      },
      {
        header: translateText('slug'),
        key: 'slug',
        sortable: true,
        render: (brand: Brand) => (
          <span className="text-sm text-foreground/70">
            {brand.slug ? `@${brand.slug}` : '-'}
          </span>
        ),
      },
      {
        header: translateText('platforms'),
        key: 'credentials',
        render: (brand: Brand) => (
          <ConnectedAccountStack
            emptyLabel={translateText('none')}
            items={(brand.credentials ?? []).map((credential) => ({
              ...toConnectedAccount(credential),
              id: credential.id,
            }))}
          />
        ),
      },
      {
        header: translateText('created'),
        key: 'createdAt',
        sortable: true,
        render: (brand: Brand) => <TableDateCell value={brand.createdAt} />,
      },
    ],
    [translateText],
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
        emptyLabel={translateText('noBrandsYet')}
        emptyState={
          <EmptyState
            title={translateText('noBrandsYet')}
            icon={Building2}
            action={{
              label: translateText('addBrand'),
              onClick: () => openBrandCreateModal(() => void refresh()),
              variant: ButtonVariant.DEFAULT,
            }}
          />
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

      <AutoPagination
        showTotal
        totalLabel="brands"
        totals={
          brandsPage
            ? { totalDocs: brandsPage.total, totalPages: brandsPage.totalPages }
            : EMPTY_PAGE_TOTALS
        }
      />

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
