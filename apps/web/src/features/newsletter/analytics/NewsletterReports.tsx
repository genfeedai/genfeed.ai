'use client';

import {
  ANALYTICS_DATE_SEARCH_KEYS,
  restoreAnalyticsSurfaceState,
} from '@app/(protected)/[orgSlug]/[brandSlug]/analytics/_surface/analytics-work-surface-state';
import {
  AnalyticsProvider,
  useAnalyticsContext,
} from '@contexts/analytics/analytics-context';
import { Timeframe } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { formatApiDate } from '@helpers/utils/date-range.util';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FormDateRangePicker from '@ui/primitives/date-range-picker';
import { ChartColumn } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import NewsletterAnalyticsPage from './NewsletterAnalyticsPage';

function Reports() {
  const translate = useTranslations('pages.publishing.newsletter.module');
  const { dateRange, setDateRange, triggerRefresh, isRefreshing } =
    useAnalyticsContext();
  return (
    <Container
      label={translate('reports')}
      icon={ChartColumn}
      refresh={
        <ButtonRefresh onClick={triggerRefresh} isRefreshing={isRefreshing} />
      }
      right={
        <SubbarControls
          dateRange={
            <FormDateRangePicker
              value={dateRange}
              onChange={setDateRange}
              defaultPreset={Timeframe.D7}
            />
          }
        />
      }
    >
      <NewsletterAnalyticsPage />
    </Container>
  );
}
export default function NewsletterReports() {
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const restored = restoreAnalyticsSurfaceState({
    pathname: APP_ROUTES.ANALYTICS.NEWSLETTER,
    searchParams: new URLSearchParams(search.toString()),
  });
  return (
    <AnalyticsProvider
      restoredDateRange={restored.dateRange}
      onDateRangeChange={(range) => {
        const params = new URLSearchParams(search.toString());
        if (range.startDate)
          params.set(
            ANALYTICS_DATE_SEARCH_KEYS.startDate,
            formatApiDate(range.startDate),
          );
        if (range.endDate)
          params.set(
            ANALYTICS_DATE_SEARCH_KEYS.endDate,
            formatApiDate(range.endDate),
          );
        router.replace(`${pathname}?${params}`, { scroll: false });
      }}
    >
      <Reports />
    </AnalyticsProvider>
  );
}
