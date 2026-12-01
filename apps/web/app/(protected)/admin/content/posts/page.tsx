import AdminPostsRoute from '@app/(protected)/admin/content/posts/AdminPostsRoute';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('posts');

export default function AdminPostsPage() {
  return (
    <Suspense fallback={null}>
      <AdminPostsRoute />
    </Suspense>
  );
}
