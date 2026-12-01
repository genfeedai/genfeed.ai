import dynamic from 'next/dynamic';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('overview');
const OverviewPageContent = dynamic(
  () => import('@protected/overview/overview-page'),
);

export default function OverviewPage() {
  return (
    <Suspense fallback={null}>
      <OverviewPageContent />
    </Suspense>
  );
}
