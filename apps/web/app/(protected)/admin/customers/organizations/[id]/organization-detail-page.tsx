'use client';

import {
  AnalyticsProvider,
  useAnalyticsContext,
} from '@contexts/analytics/analytics-context';
import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import { ButtonSize, ButtonVariant, Timeframe } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  getCustomerSettingsPageId,
  parseCustomerSettingsPage,
} from '@genfeedai/contracts/constants';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import type { OrganizationDetailPageProps } from '@genfeedai/props/admin/organization-detail-page.props';
import OrganizationCommunity from '@protected/customers/organizations/components/organization-community';
import OrganizationLibrary from '@protected/customers/organizations/components/organization-library';
import OrganizationProfileHeader from '@protected/customers/organizations/components/organization-profile-header';
import OrganizationSpendingPanel from '@protected/customers/organizations/components/organization-spending-panel';
import { useOrganizationProfile } from '@protected/customers/organizations/hooks/use-organization-profile';
import EconomicsPeriodFilter from '@protected/economics/economics-period-filter';
import { DEFAULT_ECONOMICS_PERIOD_DAYS } from '@protected/economics/economics-report.util';
import { useUnitEconomicsReport } from '@protected/economics/unit-economics/use-unit-economics-report';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import LazyLoadingFallback from '@ui/loading/fallback/LazyLoadingFallback';
import { Button } from '@ui/primitives/button';
import DateRangePicker from '@ui/primitives/date-range-picker';
import { Building2, Settings } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import LearningReportPanel from '@/features/admin/learning/learning-report-panel';
import { useLearningReport } from '@/features/admin/learning/use-learning-report';
import AnalyticsOrganizationOverview from '@/features/analytics/organization-overview/analytics-organization-overview';
import { useSettingsModal } from '@/features/settings/modal/use-settings-modal';
import { readRouteParam } from '@/lib/route-params';

const CustomerSettingsWindow = dynamic(
  () =>
    import(
      '@protected/customers/organizations/components/customer-settings/CustomerSettingsWindow'
    ),
  { loading: () => null },
);

function OrganizationDetailPageContent({
  activeTab,
}: OrganizationDetailPageProps) {
  const translate = useTranslations('pages.adminOrganizations');
  const params = useRouteParams<{ id?: string | string[] }>();
  const organizationId = readRouteParam(params?.id);

  const translateSettings = useTranslations('pages.adminOrganizationReleases');
  const { open: openSettings, pageId: settingsPageId } = useSettingsModal();
  const { data: profile, isLoading: isProfileLoading } =
    useOrganizationProfile(organizationId);
  useRegisterBreadcrumbLeaf(organizationId ?? '', profile?.name);
  const {
    isRefreshing: isAnalyticsRefreshing,
    setDateRange,
    toolbarNode,
    triggerRefresh,
  } = useAnalyticsContext();

  const isLearningTab = activeTab === 'learning';
  const learning = useLearningReport({
    isEnabled: isLearningTab,
    organizationId: organizationId ?? '',
  });
  const isSpendingTab = activeTab === 'spending';
  const [spendingPeriodDays, setSpendingPeriodDays] = useState(
    DEFAULT_ECONOMICS_PERIOD_DAYS,
  );
  const spending = useUnitEconomicsReport({
    isEnabled: isSpendingTab && Boolean(organizationId),
    organizationId,
    periodDays: spendingPeriodDays,
  });

  // The prerendered shell has no id yet. It declares the same chrome mode, so
  // the topbar never flips when the id arrives.
  if (!organizationId) {
    return (
      <AdminPageShell title={translate('detailTitle')} icon={Building2}>
        <LazyLoadingFallback className="min-h-0" />
      </AdminPageShell>
    );
  }

  // The id until the name loads, and when it never does: staff always see
  // which customer they are changing.
  const organizationName = profile?.name || organizationId;
  const isLibraryTab = activeTab === 'library';
  const isCommunityTab = activeTab === 'community';
  const handleSpendingPeriodChange = (days: string) => {
    setSpendingPeriodDays(days);
    spending.resetPage();
  };

  return (
    <>
      <AdminPageShell
        title={translate('detailTitle')}
        icon={Building2}
        tabs={{
          ariaLabel: translate('detailTitle'),
          tabs: [
            {
              href: `${APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}/${organizationId}`,
              label: translate('analyticsTab'),
              matchMode: 'exact',
              id: 'analytics',
            },
            {
              href: `${APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}/${organizationId}/spending`,
              label: translate('spendingTab'),
              id: 'spending',
            },
            {
              href: `${APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}/${organizationId}/learning`,
              label: translate('learningTab'),
              id: 'learning',
            },
            {
              href: `${APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}/${organizationId}/library`,
              label: translate('libraryTab'),
              id: 'library',
            },
            {
              href: `${APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}/${organizationId}/community`,
              label: translate('communityTab'),
              id: 'community',
            },
          ],
        }}
        onRefresh={
          isLibraryTab || isCommunityTab
            ? undefined
            : isLearningTab
              ? () => void learning.refetch()
              : isSpendingTab
                ? () => void spending.refetch()
                : triggerRefresh
        }
        isRefreshing={
          isLearningTab
            ? learning.isFetching
            : isSpendingTab
              ? spending.isFetching && !spending.isLoading
              : isAnalyticsRefreshing
        }
        secondaryActions={
          <Button
            ariaLabel={translateSettings('openSettingsOf', {
              name: organizationName,
            })}
            icon={<Settings />}
            label={translateSettings('openSettings')}
            onClick={() => openSettings(getCustomerSettingsPageId('apps'))}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          />
        }
        filters={
          isLearningTab || isLibraryTab || isCommunityTab || isSpendingTab
            ? undefined
            : toolbarNode
        }
        dateRange={
          isLearningTab ||
          isLibraryTab ||
          isCommunityTab ? undefined : isSpendingTab ? (
            <EconomicsPeriodFilter
              onChange={handleSpendingPeriodChange}
              value={spendingPeriodDays}
            />
          ) : (
            <DateRangePicker
              onChange={setDateRange}
              defaultPreset={Timeframe.D7}
            />
          )
        }
      >
        <div className="flex flex-col gap-6">
          <OrganizationProfileHeader
            isLoading={isProfileLoading}
            profile={profile}
          />
          {isLibraryTab ? (
            <OrganizationLibrary organizationId={organizationId} />
          ) : isCommunityTab ? (
            <OrganizationCommunity organizationId={organizationId} />
          ) : isLearningTab ? (
            <LearningReportPanel
              hasOrganization
              isError={learning.isError}
              isLoading={learning.isLoading}
              onRetry={() => void learning.refetch()}
              report={learning.data}
            />
          ) : isSpendingTab ? (
            <OrganizationSpendingPanel
              error={spending.error}
              isLoading={spending.isLoading}
              onSortChange={spending.onSortChange}
              report={spending.data}
              sortDirection={spending.sortDirection}
              sortKey={spending.sortKey}
            />
          ) : (
            <AnalyticsOrganizationOverview
              organizationId={organizationId}
              basePath={APP_ROUTES.ADMIN.CUSTOMERS.ROOT}
            />
          )}
        </div>
      </AdminPageShell>
      {parseCustomerSettingsPage(settingsPageId) ? (
        <CustomerSettingsWindow
          organizationId={organizationId}
          organizationLogoUrl={profile?.logo}
          organizationName={organizationName}
        />
      ) : null}
    </>
  );
}

/**
 * One organization: its analytics at `/admin/customers/organizations/:id`, its revenue,
 * cost and margin at `/admin/customers/organizations/:id/spending`, its prompt slot
 * learning report at `/admin/customers/organizations/:id/learning`, the content it has
 * generated at `/admin/customers/organizations/:id/library` and what it shows on
 * genfeed.ai/community at `/admin/customers/organizations/:id/community`, as
 * route tabs. Its settings open in a window over any of them
 * (`?settings=customer/apps`).
 */
export default function OrganizationDetailPage({
  activeTab,
}: OrganizationDetailPageProps) {
  return (
    <AnalyticsProvider>
      <Suspense fallback={null}>
        <OrganizationDetailPageContent activeTab={activeTab} />
      </Suspense>
    </AnalyticsProvider>
  );
}
