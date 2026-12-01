import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { Suspense } from 'react';
import AnalyticsBrandsList from '@/features/analytics/brands-list/analytics-brands-list';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('brandsAnalytics');

export default function BrandsAnalyticsPage() {
  return (
    <Suspense fallback={null}>
      <AnalyticsBrandsList
        basePath={APP_ROUTES.ADMIN.CUSTOMERS.ROOT}
        isBrandScoped={false}
      />
    </Suspense>
  );
}
