import IngredientsListRoute from '@app/(protected)/admin/content/ingredients/[type]/IngredientsListRoute';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('assets');

export default function IngredientsRootPage() {
  return (
    <Suspense fallback={null}>
      <IngredientsListRoute />
    </Suspense>
  );
}
