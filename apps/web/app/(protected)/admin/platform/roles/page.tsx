import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import RolesList from '@protected/platform/roles/roles-list';
import { Suspense } from 'react';

export const generateMetadata = createPageMetadata('Roles');

export default function RolesPage() {
  return (
    <Suspense fallback={null}>
      <RolesList />
    </Suspense>
  );
}
