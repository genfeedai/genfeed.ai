'use client';

import { PageScope } from '@genfeedai/contracts';
import { Suspense } from 'react';
import IngredientsList from '@/features/ingredients/list/ingredients-list';
import LibraryBrowser from '@/features/library/browser/library-browser';

/**
 * The admin Library: the in-app `LibraryBrowser` across every organization.
 * Type (`?type=image`), organization, brand, search and the other filters are
 * query params, like the in-app Library.
 */
export default function IngredientsListRoute() {
  return (
    <LibraryBrowser scope={PageScope.SUPERADMIN}>
      <Suspense fallback={null}>
        <IngredientsList
          folderNavigation="shell"
          scope={PageScope.SUPERADMIN}
          type="ingredients"
        />
      </Suspense>
    </LibraryBrowser>
  );
}
