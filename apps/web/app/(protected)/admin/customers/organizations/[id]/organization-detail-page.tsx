'use client';

import {
  AnalyticsProvider,
  useAnalyticsContext,
} from '@contexts/analytics/analytics-context';
import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import { Timeframe } from '@genfeedai/contracts';
import { APP_ROUTES, isReleaseItemId } from '@genfeedai/contracts/constants';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import type { OrganizationDetailPageProps } from '@genfeedai/props/admin/organization-detail-page.props';
import OrganizationAppAccess from '@protected/customers/organizations/components/organization-app-access';
import OrganizationCommunity from '@protected/customers/organizations/components/organization-community';
import OrganizationLibrary from '@protected/customers/organizations/components/organization-library';
import OrganizationProfileHeader from '@protected/customers/organizations/components/organization-profile-header';
import { OrganizationSettingsTable } from '@protected/customers/organizations/components/organization-settings-table';
import OrganizationSpendingPanel from '@protected/customers/organizations/components/organization-spending-panel';
import { useOrganizationProfile } from '@protected/customers/organizations/hooks/use-organization-profile';
import { useOrganizationSettings } from '@protected/customers/organizations/hooks/use-organization-settings';
import EconomicsPeriodFilter from '@protected/economics/economics-period-filter';
import { DEFAULT_ECONOMICS_PERIOD_DAYS } from '@protected/economics/economics-report.util';
import { useUnitEconomicsReport } from '@protected/economics/unit-economics/use-unit-economics-report';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import { Alert } from '@ui/primitives/alert';
import DateRangePicker from '@ui/primitives/date-range-picker';
import { Building2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import LearningReportPanel from '@/features/admin/learning/learning-report-panel';
import { useLearningReport } from '@/features/admin/learning/use-learning-report';
import AnalyticsOrganizationOverview from '@/features/analytics/organization-overview/analytics-organization-overview';
import { readRouteParam } from '@/lib/route-params';

function OrganizationDetailPageContent({
  activeTab,
}: OrganizationDetailPageProps) {
  const translate = useTranslations('pages.adminOrganizations');
  const params = useRouteParams<{ id?: string | string[] }>();
  const organizationId = readRouteParam(params?.id);

  const { settings, isLoading, isRefreshing, error, refresh, updateSettings } =
    useOrganizationSettings(organizationId);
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

  // Every branch declares the same chrome mode so the topbar never flips
  // between the missing-id and loaded states.
  if (!organizationId) {
    return (
      <AdminPageShell title={translate('detailTitle')} icon={Building2}>
        <Alert variant="warning">{translate('missingId')}</Alert>
      </AdminPageShell>
    );
  }

  const isSettingsTab = activeTab === 'settings';
  const isLibraryTab = activeTab === 'library';
  const isCommunityTab = activeTab === 'community';
  const handleSpendingPeriodChange = (days: string) => {
    setSpendingPeriodDays(days);
    spending.resetPage();
  };

  return (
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
          {
            href: `${APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}/${organizationId}/settings`,
            label: translate('settingsTab'),
            id: 'settings',
          },
        ],
      }}
      onRefresh={
        isLibraryTab || isCommunityTab
          ? undefined
          : isSettingsTab
            ? () => refresh()
            : isLearningTab
              ? () => void learning.refetch()
              : isSpendingTab
                ? () => void spending.refetch()
                : triggerRefresh
      }
      isRefreshing={
        isSettingsTab
          ? isRefreshing
          : isLearningTab
            ? learning.isFetching
            : isSpendingTab
              ? spending.isFetching && !spending.isLoading
              : isAnalyticsRefreshing
      }
      filters={
        isSettingsTab ||
        isLearningTab ||
        isLibraryTab ||
        isCommunityTab ||
        isSpendingTab
          ? undefined
          : toolbarNode
      }
      dateRange={
        isSettingsTab ||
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
        ) : isSettingsTab ? (
          error ? (
            <Alert variant="destructive">
              {translate('settingsLoadError')}
            </Alert>
          ) : (
            <>
              {settings ? (
                <OrganizationAppAccess
                  hasOrganizationBilling={
                    settings.hasOrganizationBilling !== false
                  }
                  isReleasePreviewEnabled={
                    settings.isReleasePreviewEnabled === true
                  }
                  moduleOverrides={settings.moduleOverrides ?? {}}
                  releasedItemIds={(settings.releasedItemIds ?? []).filter(
                    isReleaseItemId,
                  )}
                  onChange={(change) => updateSettings(change)}
                />
              ) : null}
              <OrganizationSettingsTable
                settings={settings}
                isLoading={isLoading}
                organizationId={organizationId}
                onUpdate={refresh}
              />
            </>
          )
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
  );
}

/**
 * One organization: its analytics at `/admin/customers/organizations/:id`, its revenue,
 * cost and margin at `/admin/customers/organizations/:id/spending`, its prompt slot
 * learning report at `/admin/customers/organizations/:id/learning`, the content it has
 * generated at `/admin/customers/organizations/:id/library`, what it shows on
 * genfeed.ai/community at `/admin/customers/organizations/:id/community` and its settings (release
 * preview, released apps, per-organization settings) at
 * `/admin/customers/organizations/:id/settings`, as route tabs.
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
