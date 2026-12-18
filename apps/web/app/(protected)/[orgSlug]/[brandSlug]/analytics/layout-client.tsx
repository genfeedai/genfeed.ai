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
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';

import AnalyticsWorkSurfaceAdapter, {
  AnalyticsScopedExportMenu,
} from './_surface/analytics-work-surface-adapter';

function AnalyticsLayoutContent({ children }: LayoutProps) {
  const {
    dateRange,
    isRefreshing,
    searchNode,
    setDateRange,
    toolbarNode,
    triggerRefresh,
  } = useAnalyticsContext();
  const translate = useTranslations('pages.analytics.layout');
  // Overview, Hooks, Insights and the other Analytics pages share this layout,
  // so the page header names the page the menu has open, not the section.
  const path = usePathname();
  const hasReportingPeriod = !['breakouts', 'streaks', 'insights'].includes(
    path?.split('/').filter(Boolean).at(-1) ?? '',
  );
  const { breadcrumbPageLabel } = useSidebarNavigation();

  return (
    <Container
      label={breadcrumbPageLabel || translate('brand.title')}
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
            hasReportingPeriod && (
              <FormDateRangePicker
                onChange={setDateRange}
                defaultPreset={Timeframe.D7}
                value={dateRange}
              />
            )
          }
        />
      }
    >
      <ErrorBoundary
        presentation="inline"
        title={translate('errorTitle')}
        description={translate('brand.errorDescription')}
      >
        {children}
      </ErrorBoundary>
    </Container>
  );
}

export default function AnalyticsLayout({ children }: LayoutProps) {
  return (
    <AnalyticsWorkSurfaceAdapter>
      <AnalyticsLayoutContent>{children}</AnalyticsLayoutContent>
    </AnalyticsWorkSurfaceAdapter>
  );
}
