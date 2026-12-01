import FilteredListRoute from '@app/(protected)/admin/content/tags/FilteredListRoute';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('tags');

export default function FilteredListPage() {
  return (
    <Suspense fallback={null}>
      <FilteredListRoute />
    </Suspense>
  );
}
