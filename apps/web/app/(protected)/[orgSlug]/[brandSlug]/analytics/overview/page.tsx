import { PageScope } from '@genfeedai/contracts';
import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import AnalyticsOverview from '@/features/analytics/overview/analytics-overview';
import DailyCoach from './daily-coach';

export const generateMetadata = createPageMetadata('Analytics Overview');

export default function AnalyticsOverviewPage() {
  return (
    <>
      <DailyCoach />
      <AnalyticsOverview scope={PageScope.BRAND} />
    </>
  );
}
