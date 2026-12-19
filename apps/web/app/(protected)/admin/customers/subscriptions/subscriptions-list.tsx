'use client';

import {
  APP_ROUTES,
  EMPTY_PAGE_TOTALS,
  formatCreditBalanceExact,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import type { IOrganizationBilling } from '@genfeedai/contracts/interfaces';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { usePagedAuthedQuery } from '@hooks/auth/use-paged-authed-query/use-paged-authed-query';
import type { TableAction, TableColumn } from '@props/ui/display/table.props';
import { SubscriptionsService } from '@services/billing/subscriptions.service';
import { ClipboardService } from '@services/core/clipboard.service';
import { logger } from '@services/core/logger.service';
import { useQueryClient } from '@tanstack/react-query';
import SearchField from '@ui/content/search-field/SearchField';
import { createSummaryRowSidebar } from '@ui/display/table/summary-row-sidebar';
import AppTable from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import TableUserCell from '@ui/display/table/TableUserCell';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Badge } from '@ui/primitives/badge';
import { Progress } from '@ui/primitives/progress';
import { Copy, CreditCard, ShieldAlert } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import { useTableSort } from '@/hooks/ui/use-table-sort/use-table-sort';
import CreditHoldsPanel from './credit-holds-panel';

const SubscriptionSidebarActivity = dynamic(
  () => import('./subscription-sidebar-activity'),
  { ssr: false },
);

const EMPTY_CELL = '-';
const EMPTY_BILLING: IOrganizationBilling[] = [];

// Plan, status, balance and usage are assembled from other tables after the
// page is read, so only the organization's own columns can order the list.
const SUBSCRIPTION_SORT_KEYS = ['organizationName', 'ownerEmail'];

function getOrganizationHref(row: IOrganizationBilling): string {
  return `${APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}/${row.organizationId}`;
}

/**
 * The organization's tier, plus PAYG when it has bought a credit pack: PAYG is
 * not a tier, so a PAYG buyer without a subscription is still on Free.
 */
function PlanBadges({
  paygLabel,
  row,
}: {
  paygLabel: string;
  row: IOrganizationBilling;
}) {
  if (!row.tier && !row.hasPaygPurchase) {
    return <>{EMPTY_CELL}</>;
  }

  return (
    <span className="flex items-center gap-1">
      {row.tier ? <Badge variant="outline">{row.tier}</Badge> : null}
      {row.hasPaygPurchase ? (
        <Badge variant="outline">{paygLabel}</Badge>
      ) : null}
    </span>
  );
}

export default function SubscriptionsList() {
  const t = useTranslations('pages.adminCreditHolds');
  const rowSidebarT = useTranslations('ui.rowSidebar');
  const fieldsT = useTranslations('ui.rowSidebar.fields');
  const subscriptionT = useTranslations('ui.rowSidebar.subscription');
  const translateTotal = useTranslations('ui.listTotals');
  const clipboardService = ClipboardService.getInstance();
  const searchParams = useSearchParams();
  const currentPage = Number(searchParams.get('page')) || 1;
  // The stuck-hold email links here with the organization to review.
  const linkedHoldsOrganizationId = searchParams.get('creditHolds');
  const { search, setSearch } = useAdminSearchParam();
  const { sort, sortKey, sortDirection, onSortChange } = useTableSort({
    allowedKeys: SUBSCRIPTION_SORT_KEYS,
  });

  const [holdsOrganization, setHoldsOrganization] =
    useState<IOrganizationBilling>();

  // Cached per page, search and sort; the footer shows the cached page's own
  // totals.
  const {
    data: billing,
    isLoading,
    isFetching,
    refetch,
  } = usePagedAuthedQuery({
    queryFn: async (service, signal) => {
      try {
        const response = await service.getAdminBilling({
          limit: ITEMS_PER_PAGE,
          page: currentPage,
          ...(search ? { search } : {}),
          ...(sort ? { sort } : {}),
        });
        return {
          items: response.data,
          total: response.totalDocs,
          totalPages: response.totalPages,
        };
      } catch (error) {
        if (!signal.aborted) {
          logger.error('GET /subscriptions/admin/billing failed', error);
        }
        throw error;
      }
    },
    queryKey: ['admin', 'subscriptions', { page: currentPage, search, sort }],
    service: (token: string) => SubscriptionsService.getInstance(token),
  });

  const isRefreshing = isFetching && !isLoading;
  const shownHoldsOrganization =
    holdsOrganization ??
    billing?.items?.find(
      (row) => row.organizationId === linkedHoldsOrganizationId,
    );

  const queryClient = useQueryClient();
  // The header Refresh also reloads the open credit holds panel, which has no
  // refresh control of its own.
  const refresh = () => {
    refetch();
    void queryClient.invalidateQueries({ queryKey: ['admin', 'credit-holds'] });
  };

  const handleCopy = async (customerId: string) =>
    await clipboardService.copyToClipboard(customerId);

  const columns: TableColumn<IOrganizationBilling>[] = [
    {
      header: t('columnOrganization'),
      key: 'organizationName',
      sortable: true,
      render: (row: IOrganizationBilling) => row.organizationName,
    },
    {
      header: t('columnOwner'),
      key: 'ownerEmail',
      sortable: true,
      render: (row: IOrganizationBilling) => (
        <TableUserCell emptyLabel={EMPTY_CELL} email={row.ownerEmail} />
      ),
    },
    {
      header: t('columnPlan'),
      key: 'tier',
      render: (row: IOrganizationBilling) => (
        <PlanBadges row={row} paygLabel={t('planPayg')} />
      ),
    },
    {
      header: t('columnStatus'),
      key: 'status',
      render: (row: IOrganizationBilling) =>
        row.status ? <Badge status={row.status} /> : EMPTY_CELL,
    },
    {
      header: t('columnBalance'),
      key: 'balance',
      render: (row: IOrganizationBilling) =>
        formatCreditBalanceExact(row.balance),
    },
    {
      header: t('columnUsed'),
      key: 'usedPercent',
      render: (row: IOrganizationBilling) =>
        row.planLimit > 0 ? (
          <div className="flex items-center gap-2">
            <Progress value={row.usedPercent} className="w-24" />
            <span className="text-muted-foreground text-sm">
              {Math.round(row.usedPercent)}%
            </span>
          </div>
        ) : (
          EMPTY_CELL
        ),
    },
    {
      header: t('columnFlag'),
      key: 'isMaxedOut',
      render: (row: IOrganizationBilling) => {
        if (row.isMaxedOut) {
          return <Badge variant="destructive">{t('flagMaxedOut')}</Badge>;
        }

        if (row.isUnderUsing) {
          return <Badge variant="outline">{t('flagUnderUsing')}</Badge>;
        }

        return EMPTY_CELL;
      },
    },
    {
      header: t('columnCustomerId'),
      key: 'stripeCustomerId',
      render: (row: IOrganizationBilling) =>
        row.stripeCustomerId ? (
          <span className="font-mono text-xs">{row.stripeCustomerId}</span>
        ) : (
          EMPTY_CELL
        ),
    },
    {
      header: t('columnPeriodEnd'),
      key: 'currentPeriodEnd',
      render: (row: IOrganizationBilling) => (
        <TableDateCell hasTime={false} value={row.currentPeriodEnd} />
      ),
    },
  ];

  const actions: TableAction<IOrganizationBilling>[] = [
    {
      icon: <Copy />,
      isVisible: (row: IOrganizationBilling) => Boolean(row.stripeCustomerId),
      onClick: (row: IOrganizationBilling) => {
        if (row.stripeCustomerId) {
          void handleCopy(row.stripeCustomerId);
        }
      },
      tooltip: t('copyCustomerId'),
    },
    {
      href: (row: IOrganizationBilling) =>
        row.stripeCustomerId
          ? `https://dashboard.stripe.com/customers/${row.stripeCustomerId}`
          : undefined,
      icon: <CreditCard />,
      isExternal: true,
      tooltip: t('openStripe'),
    },
    {
      icon: <ShieldAlert />,
      onClick: (row: IOrganizationBilling) => setHoldsOrganization(row),
      tooltip: t('reviewHolds'),
    },
  ];

  const rowSidebar = createSummaryRowSidebar<IOrganizationBilling>({
    getBadges: (row) => (
      <>
        {row.tier || row.hasPaygPurchase ? (
          <PlanBadges row={row} paygLabel={t('planPayg')} />
        ) : null}
        {row.status ? <Badge status={row.status} /> : null}
      </>
    ),
    getFacts: (row) => [
      { id: 'owner', label: subscriptionT('owner'), value: row.ownerEmail },
      {
        id: 'customer',
        label: subscriptionT('customerId'),
        value: row.stripeCustomerId,
      },
      {
        id: 'balance',
        label: fieldsT('balance'),
        value: formatCreditBalanceExact(row.balance),
      },
      {
        id: 'usage',
        label: subscriptionT('usage'),
        value:
          row.planLimit > 0 ? `${Math.round(row.usedPercent)}%` : undefined,
      },
      {
        id: 'periodEnd',
        label: subscriptionT('periodEnd'),
        value: row.currentPeriodEnd
          ? formatShortDate(row.currentPeriodEnd, { hasTime: false })
          : undefined,
      },
    ],
    getId: (row) => row.organizationId,
    getOpenHref: getOrganizationHref,
    getSubtitle: (row) => row.ownerEmail ?? undefined,
    getTitle: (row) => row.organizationName || rowSidebarT('notAvailable'),
    kind: 'record',
    openLabel: subscriptionT('openOrganization'),
    renderExtra: (row) => (
      <SubscriptionSidebarActivity organizationId={row.organizationId} />
    ),
  });

  return (
    <AdminPageShell
      title={t('subscriptionsTitle')}
      icon={CreditCard}
      search={
        <SearchField
          ariaLabel={t('searchSubscriptions')}
          onSearch={setSearch}
          placeholder={t('searchSubscriptions')}
          value={search}
        />
      }
      onRefresh={() => refresh()}
      isRefreshing={isRefreshing}
    >
      <AppTable<IOrganizationBilling>
        items={billing?.items ?? EMPTY_BILLING}
        isLoading={isLoading}
        columns={columns}
        actions={actions}
        onSortChange={onSortChange}
        sortDirection={sortDirection}
        sortKey={sortKey}
        getRowKey={(row) => row.organizationId}
        getRowLink={(row) => ({
          href: getOrganizationHref(row),
          label: rowSidebarT('openNamed', { name: row.organizationName }),
        })}
        rowSidebar={rowSidebar}
        emptyLabel={t('subscriptionsEmpty')}
      />

      <div className="mt-4">
        <AutoPagination
          showTotal
          totalLabel={translateTotal('organizations', {
            count: billing?.totals.totalDocs ?? 0,
          })}
          totals={billing?.totals ?? EMPTY_PAGE_TOTALS}
        />
      </div>

      {shownHoldsOrganization && (
        <CreditHoldsPanel
          key={shownHoldsOrganization.organizationId}
          organizationId={shownHoldsOrganization.organizationId}
          organizationName={shownHoldsOrganization.organizationName}
        />
      )}
    </AdminPageShell>
  );
}
