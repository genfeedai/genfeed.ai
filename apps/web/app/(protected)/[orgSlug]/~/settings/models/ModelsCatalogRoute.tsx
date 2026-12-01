'use client';

import ModelsTypePageClientContent from '@app/(protected)/[orgSlug]/~/settings/models/models-page-content';
import { useSearchParams } from 'next/navigation';
import { resolveModelCategoryGroupKey } from '@/features/models/list/components/models-catalog-overview.helpers';

// The catalog filter lives in `?type=`: the rows are the same models, only
// fewer. Only catalog groups (and the `images` / `videos` aliases) filter the
// list; anything else shows the unfiltered catalog. Trainings and custom models
// are different data, so they are their own pages.
export default function ModelsCatalogRoute() {
  const searchParams = useSearchParams();
  const type = resolveModelCategoryGroupKey(searchParams?.get('type')) ?? 'all';

  return <ModelsTypePageClientContent type={type} />;
}
