import IngredientDetailRoute from '@app/(protected)/admin/content/ingredients/[id]/IngredientDetailRoute';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('asset');

export default function IngredientDetailPage() {
  return (
    <Suspense fallback={null}>
      <IngredientDetailRoute />
    </Suspense>
  );
}
