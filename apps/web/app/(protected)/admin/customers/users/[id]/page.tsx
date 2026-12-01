import UserDetailPage from '@protected/customers/users/user-detail-page';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('user');

export default function AdminUserDetailPage() {
  return (
    <Suspense fallback={null}>
      <UserDetailPage />
    </Suspense>
  );
}
