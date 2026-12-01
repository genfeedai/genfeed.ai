import UsersList from '@protected/customers/users/users-list';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('users');

export default function UsersPage() {
  return (
    <Suspense fallback={null}>
      <UsersList />
    </Suspense>
  );
}
