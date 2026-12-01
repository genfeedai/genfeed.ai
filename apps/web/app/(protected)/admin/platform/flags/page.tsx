import AdminFlagsPage from '@protected/platform/flags/admin-flags-page';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('flags');

export default function AdminFlagsRoutePage() {
  return (
    <Suspense fallback={null}>
      <AdminFlagsPage />
    </Suspense>
  );
}
