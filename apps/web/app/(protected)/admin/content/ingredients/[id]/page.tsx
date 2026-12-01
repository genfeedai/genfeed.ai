import IngredientDetailRoute from '@app/(protected)/admin/content/ingredients/[id]/IngredientDetailRoute';
import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';

export const generateMetadata = createPageMetadata('Ingredient');

export default function IngredientDetailPage() {
  return (
    <Suspense fallback={null}>
      <IngredientDetailRoute />
    </Suspense>
  );
}
