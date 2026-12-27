'use client';

import { ModelsProvider } from '@contexts/models/models-context/models-context';
import { ModelsToolbarProvider } from '@contexts/models/models-toolbar-context/models-toolbar-context';
import { TrainingsProvider } from '@contexts/models/trainings-context/trainings-context';
import { MODEL_CATEGORY_PARAM } from '@genfeedai/contracts/constants';
import { useSearchParams } from 'next/navigation';
import { resolveModelCategoryGroupKey } from '@/features/models/list/components/models-catalog-overview.helpers';
import ModelsLayoutContent from './models-layout-content';
import ModelsTypePageClientContent from './models-page-content';

/**
 * An organization's models: the catalog, its trainings and its custom models.
 * The catalog's category filter lives in `MODEL_CATEGORY_PARAM`; anything that
 * is not a category shows every model.
 */
export default function ModelsSettingsPage({ view }: { view?: string }) {
  const searchParams = useSearchParams();
  const activeType = view === 'trainings' || view === 'custom' ? view : 'all';
  const category =
    resolveModelCategoryGroupKey(searchParams?.get(MODEL_CATEGORY_PARAM)) ??
    'all';

  return (
    <ModelsProvider>
      <TrainingsProvider>
        <ModelsToolbarProvider>
          <ModelsLayoutContent activeType={activeType}>
            <ModelsTypePageClientContent
              type={activeType === 'all' ? category : activeType}
            />
          </ModelsLayoutContent>
        </ModelsToolbarProvider>
      </TrainingsProvider>
    </ModelsProvider>
  );
}
