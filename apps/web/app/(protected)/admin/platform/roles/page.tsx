import RolesList from '@protected/platform/roles/roles-list';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('roles');

export default function RolesPage() {
  return (
    <Suspense fallback={null}>
      <RolesList />
    </Suspense>
  );
}
