import UnitEconomicsReport from '@protected/economics/unit-economics/unit-economics-report';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('unitEconomics');

export default function UnitEconomicsPage() {
  return (
    <Suspense fallback={null}>
      <UnitEconomicsReport />
    </Suspense>
  );
}
