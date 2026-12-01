import AdminOrganizationsLanding from '@app/(protected)/admin/customers/organizations/admin-organizations-landing';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('organizations');

export default function AdminOrganizationsPage() {
  return (
    <Suspense fallback={null}>
      <AdminOrganizationsLanding />
    </Suspense>
  );
}
