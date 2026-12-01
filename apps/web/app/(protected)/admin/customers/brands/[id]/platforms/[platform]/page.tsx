import AdminAnalyticsBrandPlatformDetailRoute from '@app/(protected)/admin/customers/brands/[id]/platforms/[platform]/AdminAnalyticsBrandPlatformDetailRoute';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('platformAnalytics');

export default function AdminAnalyticsBrandPlatformDetailPage() {
  return (
    <Suspense fallback={null}>
      <AdminAnalyticsBrandPlatformDetailRoute />
    </Suspense>
  );
}
