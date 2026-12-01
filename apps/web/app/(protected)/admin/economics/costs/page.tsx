import EconomicsCostsReport from '@protected/economics/costs/costs-report';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('costs');

export default function EconomicsCostsPage() {
  return (
    <Suspense fallback={null}>
      <EconomicsCostsReport />
    </Suspense>
  );
}
