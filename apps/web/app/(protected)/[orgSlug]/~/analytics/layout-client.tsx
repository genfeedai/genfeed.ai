'use client';

import { useAnalyticsContext } from '@contexts/analytics/analytics-context';
import { useSidebarNavigation } from '@genfeedai/contexts/ui/sidebar-navigation-context';
import { Timeframe } from '@genfeedai/contracts';
import type { LayoutProps } from '@props/layout/layout.props';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import { ErrorBoundary } from '@ui/display/error-boundary/ErrorBoundary';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FormDateRangePicker from '@ui/primitives/date-range-picker';
import { ChartColumn } from 'lucide-react';
import { useTranslations } from 'next-intl';
import AnalyticsWorkSurfaceAdapter, {
  AnalyticsScopedExportMenu,
} from '@/../app/(protected)/[orgSlug]/[brandSlug]/analytics/_surface/analytics-work-surface-adapter';

function OrgAnalyticsLayoutContent({ children }: LayoutProps) {
  const {
    dateRange,
    isRefreshing,
    searchNode,
    setDateRange,
    toolbarNode,
    triggerRefresh,
  } = useAnalyticsContext();
  const translate = useTranslations('pages.analytics.layout');
  // Every organization Analytics page shares this layout, so the page header
  // names the page the menu has open, not the section.
  const { breadcrumbPageLabel } = useSidebarNavigation();

  return (
    <Container
      label={breadcrumbPageLabel || translate('organization.title')}
      icon={ChartColumn}
      leading={searchNode}
      refresh={
        <ButtonRefresh onClick={triggerRefresh} isRefreshing={isRefreshing} />
      }
      overflow={<AnalyticsScopedExportMenu />}
      right={
        <SubbarControls
          filters={toolbarNode}
          dateRange={
            <FormDateRangePicker
              onChange={setDateRange}
              defaultPreset={Timeframe.D7}
              value={dateRange}
            />
          }
        />
      }
    >
      <ErrorBoundary
        presentation="inline"
        title={translate('errorTitle')}
        description={translate('organization.errorDescription')}
      >
        {children}
      </ErrorBoundary>
    </Container>
  );
}

export default function OrgAnalyticsLayout({ children }: LayoutProps) {
  return (
    <AnalyticsWorkSurfaceAdapter>
      <OrgAnalyticsLayoutContent>{children}</OrgAnalyticsLayoutContent>
    </AnalyticsWorkSurfaceAdapter>
  );
}
