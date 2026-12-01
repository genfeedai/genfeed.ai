import { PageScope } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { Suspense } from 'react';
import AnalyticsOverview from '@/features/analytics/overview/analytics-overview';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('analyticsOverview');

export default function AnalyticsOverviewPage() {
  return (
    <Suspense fallback={null}>
      <AnalyticsOverview
        scope={PageScope.SUPERADMIN}
        basePath={APP_ROUTES.ADMIN.CUSTOMERS.ROOT}
      />
    </Suspense>
  );
}
