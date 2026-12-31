'use client';

import {
  LIBRARY_QUERY_KEYS,
  parseLibraryTypeKey,
} from '@genfeedai/contracts/constants';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import { notFound, useSearchParams } from 'next/navigation';
import WorkspacePagePending from '@/components/shell/workspace-frame-skeleton/WorkspacePagePending';
import IngredientDetail from '@/features/ingredients/detail/ingredient-detail';
import { readRouteParam } from '@/lib/route-params';
import type { IngredientDetailPageProps } from '@/props/content/ingredient.props';

/** The ingredient services that have an admin page, by `?type=`. */
const DETAIL_SERVICE_BY_TYPE: Readonly<Record<string, string>> = {
  image: 'images',
  video: 'videos',
};

export default function IngredientDetailRoute() {
  const params = useRouteParams<Awaited<IngredientDetailPageProps['params']>>();
  const searchParams = useSearchParams();
  const id = readRouteParam(params.id);
  const type = parseLibraryTypeKey(searchParams?.get(LIBRARY_QUERY_KEYS.TYPE));
  const service = type ? DETAIL_SERVICE_BY_TYPE[type] : undefined;

  if (!service) {
    notFound();
  }

  // The prerendered shell has no id yet: ask for nothing until it is known.
  if (!id) {
    return <WorkspacePagePending />;
  }

  return <IngredientDetail type={service} id={id} />;
}
