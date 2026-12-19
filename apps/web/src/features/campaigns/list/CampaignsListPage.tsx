'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonSize,
  ButtonVariant,
  ContentCampaignStatus,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createPublishingCampaignRoute,
} from '@genfeedai/contracts/constants';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { TableColumn, TableRowLink } from '@props/ui/display/table.props';
import type { Campaign } from '@services/content/campaigns.service';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import AppTable from '@ui/display/table/Table';
import TableRowSummary from '@ui/display/table/TableRowSummary';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import Pagination from '@ui/navigation/pagination/Pagination';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Flag, Plus } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import {
  CAMPAIGN_STATUS_FILTERS,
  CAMPAIGN_STATUS_LABELS,
  parseCampaignStatusFilter,
} from '@/features/campaigns/campaigns-status';
import CampaignCreateDialog from '@/features/campaigns/form/CampaignCreateDialog';
import { formatCampaignDate } from '@/features/campaigns/format-campaign-date';
import { useCampaigns } from '@/features/campaigns/hooks/use-campaigns';
import type { CampaignsListPageProps } from '@/features/campaigns/props/campaign-setup.props';
import { useTableSort } from '@/hooks/ui/use-table-sort/use-table-sort';

/** Columns the campaigns endpoint can order by. */
const CAMPAIGN_SORT_KEYS = ['name', 'objective', 'startDate', 'status'];

export default function CampaignsListPage({
  isCreateOpen = false,
}: CampaignsListPageProps = {}) {
  const [isCreating, setIsCreating] = useState(isCreateOpen);
  const translate = useTranslations('pages.publishing.campaigns');
  const translateTotal = useTranslations('ui.listTotals');
  const collectionScope = useCollectionScope();
  const { brands } = useBrand();
  const { href } = useOrgUrl();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const status = parseCampaignStatusFilter(searchParams?.get('status'));
  const parsedPage = Number.parseInt(searchParams?.get('page') ?? '1', 10);
  const page = Number.isFinite(parsedPage) ? Math.max(1, parsedPage) : 1;
  const { search, setSearch } = useAdminSearchParam();
  const { sort, sortKey, sortDirection, onSortChange } = useTableSort({
    allowedKeys: CAMPAIGN_SORT_KEYS,
  });
  const {
    campaigns,
    isFetching,
    isLoading,
    isError,
    refetch,
    total,
    totalPages,
  } = useCampaigns({
    page,
    search,
    sort,
    status,
  });
  const brandLabels = useMemo(() => {
    return new Map(brands.map((brand) => [brand.id, brand.label]));
  }, [brands]);
  const showBrandColumn = collectionScope.pageScope === 'org';

  const columns = useMemo((): TableColumn<Campaign>[] => {
    const nameColumn: TableColumn<Campaign> = {
      header: translate('columns.name'),
      key: 'name',
      sortable: true,
    };
    const brandColumn: TableColumn<Campaign> = {
      header: translate('columns.brand'),
      key: 'brandId',
      render: (campaign) => brandLabels.get(campaign.brandId) ?? '—',
    };
    return [
      nameColumn,
      ...(showBrandColumn ? [brandColumn] : []),
      {
        header: translate('columns.objective'),
        key: 'objective',
        sortable: true,
        render: (campaign) => campaign.objective || '—',
      },
      {
        header: translate('columns.dates'),
        key: 'startDate',
        sortable: true,
        render: (campaign) => {
          if (!campaign.startDate && !campaign.endDate) {
            return '—';
          }
          return `${formatCampaignDate(campaign.startDate)} – ${formatCampaignDate(campaign.endDate)}`;
        },
      },
      {
        header: translate('columns.status'),
        key: 'status',
        sortable: true,
        render: (campaign) => (
          <Badge status={campaign.status}>
            {CAMPAIGN_STATUS_LABELS[campaign.status] ?? campaign.status}
          </Badge>
        ),
      },
    ];
  }, [brandLabels, showBrandColumn, translate]);

  function getRowLink(campaign: Campaign): TableRowLink {
    return {
      href: href(createPublishingCampaignRoute(campaign.id)),
      label: translate('openCampaign', { name: campaign.name }),
    };
  }

  function renderCampaignSummary(campaign: Campaign) {
    return (
      <TableRowSummary
        badges={
          <Badge status={campaign.status}>
            {CAMPAIGN_STATUS_LABELS[campaign.status] ?? campaign.status}
          </Badge>
        }
        facts={[
          {
            id: 'brand',
            label: translate('columns.brand'),
            value: brandLabels.get(campaign.brandId),
          },
          {
            id: 'objective',
            label: translate('columns.objective'),
            value: campaign.objective,
          },
          {
            id: 'dates',
            label: translate('columns.dates'),
            value:
              campaign.startDate || campaign.endDate
                ? `${formatCampaignDate(campaign.startDate)} – ${formatCampaignDate(campaign.endDate)}`
                : undefined,
          },
          {
            id: 'brief',
            label: translate('brief'),
            value: campaign.brief,
          },
        ]}
        openHref={href(createPublishingCampaignRoute(campaign.id))}
        openLabel={translate('openCampaign', { name: campaign.name })}
      />
    );
  }

  function replaceStatus(nextStatus: string): void {
    const params = new URLSearchParams(searchParams?.toString() ?? '');
    if (nextStatus === 'all') {
      params.delete('status');
    } else {
      params.set('status', nextStatus);
    }
    params.delete('page');
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : (pathname ?? ''), {
      scroll: false,
    });
  }

  function replacePage(nextPage: number): void {
    const params = new URLSearchParams(searchParams?.toString() ?? '');
    const clampedPage = Math.min(
      Math.max(nextPage, 1),
      Math.max(totalPages, 1),
    );
    if (clampedPage === 1) {
      params.delete('page');
    } else {
      params.set('page', String(clampedPage));
    }
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : (pathname ?? ''), {
      scroll: false,
    });
  }

  return (
    <Container
      icon={Flag}
      label={translate('title')}
      refresh={
        <ButtonRefresh
          isRefreshing={isFetching}
          onClick={() => void refetch()}
        />
      }
      leading={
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
                label: translate('statusFilter'),
                onChange: replaceStatus,
                options: CAMPAIGN_STATUS_FILTERS,
                selection: 'single',
                value: status ?? 'all',
              },
            ]}
            isAttached
            onClear={() => replaceStatus('all')}
          />
        </SearchField>
      }
      right={
        <SubbarControls
          primaryAction={
            <Button
              onClick={() => setIsCreating(true)}
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
            >
              <Plus className="size-4" />
              {translate('newCampaign')}
            </Button>
          }
        />
      }
      titleVisibility="sr-only"
    >
      {isCreating ? (
        <CampaignCreateDialog
          onClose={() => {
            setIsCreating(false);
            if (isCreateOpen)
              router.replace(href(APP_ROUTES.PUBLISHING.CAMPAIGNS));
          }}
        />
      ) : null}
      <AppTable<Campaign>
        error={
          isError
            ? {
                title: translate('loadError'),
                onRetry: () => refetch(),
              }
            : undefined
        }
        columns={columns}
        emptyLabel={
          status === ContentCampaignStatus.ARCHIVED
            ? translate('emptyArchived')
            : search
              ? translate('emptySearch')
              : translate('emptyTitle')
        }
        empty={
          status === ContentCampaignStatus.ARCHIVED || search
            ? undefined
            : {
                action: {
                  icon: Plus,
                  label: translate('newCampaign'),
                  onClick: () => setIsCreating(true),
                },
                description: translate('emptyDescription'),
                icon: Flag,
                title: translate('emptyTitle'),
              }
        }
        getRowKey={(campaign) => campaign.id}
        getRowLink={getRowLink}
        isLoading={isLoading}
        items={campaigns}
        onSortChange={onSortChange}
        sortDirection={sortDirection}
        sortKey={sortKey}
        rowSidebar={{
          getId: (campaign) => campaign.id,
          getSubtitle: (campaign) =>
            CAMPAIGN_STATUS_LABELS[campaign.status] ?? campaign.status,
          getTitle: (campaign) => campaign.name,
          kind: 'campaign',
          render: renderCampaignSummary,
        }}
      />
      <div className="mt-4">
        <Pagination
          totalItems={total}
          totalLabel={translateTotal('campaigns', { count: total })}
          currentPage={page}
          onPageChange={replacePage}
          totalPages={totalPages}
        />
      </div>
    </Container>
  );
}
