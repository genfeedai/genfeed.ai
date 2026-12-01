import BrandDetailRoute from '@app/(protected)/admin/customers/brands/[id]/BrandDetailRoute';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('brandAnalytics');

export default function BrandDetailPage() {
  return (
    <Suspense fallback={null}>
      <BrandDetailRoute />
    </Suspense>
  );
}
