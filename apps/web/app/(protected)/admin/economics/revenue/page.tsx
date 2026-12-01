import EconomicsRevenueReport from '@protected/economics/revenue/revenue-report';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('revenue');

export default function EconomicsRevenuePage() {
  return (
    <Suspense fallback={null}>
      <EconomicsRevenueReport />
    </Suspense>
  );
}
