'use client';

import { AppAnalyticsCatalogBoundary } from '@app-i18n/AppGlobalModalIntlBoundary';
import { AnalyticsProvider } from '@contexts/analytics/analytics-context';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import {
  formatApiDate,
  getTrailingUtcDays,
} from '@helpers/utils/date-range.util';
import { ErrorBoundary } from '@ui/display/error-boundary/ErrorBoundary';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';
import FeatureGate from '@/components/guards/feature/FeatureGate';
import AnalyticsOrganizationOverview from '@/features/analytics/organization-overview/analytics-organization-overview';
import { buildAnalyticsPerformanceQuery } from '@/features/analytics/reporting-selection';
import ResultDetailsFrame from './ResultDetailsFrame';

/** The organization's numbers for the days the agent reported on. */
export default function AnalyticsResultDetails({
  days,
  onClose,
}: {
  days: number;
  onClose: () => void;
}): ReactElement {
  const translate = useTranslations('agent.resultModal');
  const { orgHref } = useOrgUrl();
  // Ends yesterday, like the agent's numbers and every analytics page.
  const [dateRange] = useState(() => getTrailingUtcDays(days));

  const pageQuery = buildAnalyticsPerformanceQuery({
    endDate: formatApiDate(dateRange.endDate),
    startDate: formatApiDate(dateRange.startDate),
  });

  return (
    <ResultDetailsFrame
      onClose={onClose}
      page={{
        href: orgHref(`${APP_ROUTES.ANALYTICS.OVERVIEW}?${pageQuery}`),
        label: translate('openAnalytics'),
      }}
      size="xl"
      title={translate('analyticsTitle', { days })}
    >
      <AppAnalyticsCatalogBoundary>
        <ErrorBoundary presentation="inline">
          <FeatureGate flagKey="analytics">
            <AnalyticsProvider restoredDateRange={dateRange}>
              <div className="p-5">
                <AnalyticsOrganizationOverview
                  basePath={orgHref(APP_ROUTES.ANALYTICS.ROOT)}
                  hasBrandSidebar={false}
                />
              </div>
            </AnalyticsProvider>
          </FeatureGate>
        </ErrorBoundary>
      </AppAnalyticsCatalogBoundary>
    </ResultDetailsFrame>
  );
}
