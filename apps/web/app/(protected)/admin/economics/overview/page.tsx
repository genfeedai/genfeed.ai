import EconomicsOverviewReport from '@protected/economics/overview/overview-report';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('economics');

export default function EconomicsOverviewPage() {
  return (
    <Suspense fallback={null}>
      <EconomicsOverviewReport />
    </Suspense>
  );
}
