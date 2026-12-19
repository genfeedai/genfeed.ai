import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import {
  buildCatalogItems,
  buildFeaturedItems,
  buildTypeTiles,
  filterCatalogItems,
} from './workflow-template-catalog';
import { CATALOG_DATA_SOURCES } from './workflow-template-state';
import type { PageState } from './workflow-template-types';

/** The loaded templates as filtered, display-ready items. */
export function useWorkflowTemplateCatalog(
  state: PageState,
  href: (path: string) => string,
) {
  const translate = useTranslations('pages.workflows.templates');
  const {
    templates,
    systemCatalog,
    featured,
    sourceStatus,
    hasSettled,
    selectedCategory,
    selectedSource,
    searchQuery,
    isBootstrapping,
  } = state;

  const catalogItems = useMemo(
    () => buildCatalogItems({ href, systemCatalog, templates }),
    [href, systemCatalog, templates],
  );
  const visibleItems = useMemo(
    () =>
      filterCatalogItems(catalogItems, {
        category: selectedCategory,
        searchQuery,
        source: selectedSource,
      }),
    [catalogItems, searchQuery, selectedCategory, selectedSource],
  );
  const featuredItems = useMemo(
    () =>
      buildFeaturedItems(featured, translate('untitledWorkflow'), {
        category: selectedCategory,
        searchQuery,
        source: selectedSource,
      }),
    [featured, searchQuery, selectedCategory, selectedSource, translate],
  );
  const categories = useMemo(
    () => buildTypeTiles(catalogItems, translate),
    [catalogItems, translate],
  );

  const isAnySourceLoading = CATALOG_DATA_SOURCES.some(
    (source) => sourceStatus[source] === 'loading',
  );
  const failedSources = CATALOG_DATA_SOURCES.filter(
    (source) => sourceStatus[source] === 'error',
  );

  return {
    catalogItems,
    categories,
    failedSources,
    featuredItems,
    // A retry keeps whatever already loaded on screen; only an empty All
    // falls back to skeletons while a request is in flight.
    isAllLoading:
      isBootstrapping ||
      !hasSettled ||
      (catalogItems.length === 0 && isAnySourceLoading),
    isAnySourceLoading,
    isFeaturedLoading: isBootstrapping || sourceStatus.featured === 'loading',
    visibleItems,
  };
}
