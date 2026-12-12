'use client';
import { ButtonSize, ButtonVariant, CardPadding } from '@genfeedai/contracts';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Card from '@ui/card/Card';
import CollectionSection from '@ui/collection/CollectionSection';
import SearchField from '@ui/content/search-field/SearchField';
import Container from '@ui/layout/container/Container';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Toggle } from '@ui/primitives/toggle';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Suspense, useMemo } from 'react';
import type { DataSource } from '@/features/workflows/props/workflow-templates-page.props';
import WorkflowGallery from '../WorkflowGallery';
import { workflowCollectionHeaderTabs } from '../workflow-library-tabs';
import { useWorkflowTemplateItems } from './useWorkflowTemplateItems';
import { useWorkflowTemplatesPage } from './useWorkflowTemplatesPage';
import { WorkflowTemplateDetailsPanel } from './WorkflowTemplateDetailsPanel';
import {
  buildCatalogItems,
  buildFeaturedItems,
  buildTypeTiles,
  CATALOG_SOURCES,
  cadenceLabel,
  categoryLabel,
  filterCatalogItems,
  isCatalogSource,
} from './workflow-template-catalog';
import { CATALOG_DATA_SOURCES, DATA_SOURCES } from './workflow-template-state';

const MIN_TYPE_TILES = 2;

function WorkflowTemplatesPageContent() {
  const translate = useTranslations('pages.workflows.templates');
  const translateWorkflows = useTranslations('common.automation.workflows');
  const page = useWorkflowTemplatesPage();
  const {
    state,
    previewOnly,
    subscriptionHref,
    dispatch,
    href,
    detailsItem,
    setDetailsItem,
    loadSources,
    templateId,
    retryBootstrap,
  } = page;
  const {
    templates,
    systemCatalog,
    featured,
    sourceStatus,
    hasSettled,
    selectedCategory,
    selectedSource,
    searchQuery,
    actionError,
    isBootstrapping,
    installingCanonicalId,
    copyingFeaturedWorkflowId,
  } = state;
  const {
    sourceLabel,
    renderTemplateCard,

    detailsInstallAction,
  } = useWorkflowTemplateItems({
    previewOnly,
    copyingFeaturedWorkflowId,
    installingCanonicalId,
    copyFeaturedWorkflow: page.copyFeaturedWorkflow,
    installSystemEntry: page.installSystemEntry,
    setDetailsItem,
  });
  const isAnySourceLoading = CATALOG_DATA_SOURCES.some(
    (source) => sourceStatus[source] === 'loading',
  );
  const catalogItems = useMemo(
    () =>
      buildCatalogItems({
        href,
        systemCatalog,
        templates,
      }),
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

  const typeTiles = useMemo(
    () => buildTypeTiles(catalogItems, translate),
    [catalogItems, translate],
  );

  const failedSources = CATALOG_DATA_SOURCES.filter(
    (source) => sourceStatus[source] === 'error',
  );
  const isFeaturedLoading =
    isBootstrapping || sourceStatus.featured === 'loading';
  // A retry keeps whatever already loaded on screen; only an empty All
  // falls back to skeletons while a request is in flight.
  const isAllLoading =
    isBootstrapping ||
    !hasSettled ||
    (catalogItems.length === 0 && isAnySourceLoading);
  const hasLoadFailure = failedSources.length > 0;

  function loadErrorMessage(sources: readonly DataSource[]): string {
    if (sources.length > 1) {
      return translate('errors.load');
    }
    switch (sources[0]) {
      case 'featured':
        return translate('errors.loadFeatured');
      case 'templates':
        return translate('errors.loadTemplates');
      default:
        return translate('errors.loadCatalog');
    }
  }

  function renderLoadError(sources: readonly DataSource[]) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>{loadErrorMessage(sources)}</span>
        <Button
          variant={ButtonVariant.SECONDARY}
          size={ButtonSize.SM}
          onClick={() => void loadSources(sources)}
        >
          {translate('retry')}
        </Button>
      </div>
    );
  }

  const categoryOptions = [
    { id: 'all', label: categoryLabel('all', translate) },
    ...typeTiles.map((tile) => ({ id: tile.id, label: tile.label })),
  ];

  const clearFilters = () => dispatch({ type: 'CLEAR_FILTERS' });

  const catalogChrome = {
    headerTabs: workflowCollectionHeaderTabs(href),
    label: translateWorkflows('library.title'),
    leading: (
      <SearchField
        onSearch={(value) =>
          dispatch({ type: 'SET_SEARCH', searchQuery: value })
        }
        placeholder={translate('searchPlaceholder')}
        value={searchQuery}
      >
        <FilterMenu
          isAttached
          facets={[
            {
              defaultValue: 'all',
              key: 'source',
              label: translate('source'),
              onChange: (value) => {
                if (isCatalogSource(value)) {
                  dispatch({ type: 'SET_SOURCE', source: value });
                }
              },
              options: CATALOG_SOURCES.map((source) => ({
                label: sourceLabel(source),
                value: source,
              })),
              selection: 'single',
              value: selectedSource,
            },
            {
              defaultValue: 'all',
              key: 'category',
              label: translate('category'),
              onChange: (value) =>
                dispatch({ type: 'SET_CATEGORY', category: value }),
              options: categoryOptions.map((option) => ({
                label: option.label,
                value: option.id,
              })),
              selection: 'single',
              value: selectedCategory,
            },
          ]}
          onClear={clearFilters}
        />
      </SearchField>
    ),
    refresh: (
      <ButtonRefresh
        isRefreshing={isAnySourceLoading}
        onClick={() => void loadSources(DATA_SOURCES)}
      />
    ),
    titleVisibility: 'sr-only' as const,
  };

  const isCatalogEmpty =
    hasSettled &&
    !isAnySourceLoading &&
    !isBootstrapping &&
    !hasLoadFailure &&
    catalogItems.length === 0;

  const selection =
    previewOnly && templateId
      ? catalogItems.find(
          (item) =>
            item.id === `template-${templateId}` ||
            item.systemEntry?.canonicalId === templateId,
        )
      : undefined;
  return (
    <Container {...catalogChrome}>
      {previewOnly ? (
        <div className="mb-4 flex flex-col gap-3 rounded-lg border border-border p-3 sm:flex-row sm:flex-wrap sm:items-center">
          <InlineMessage className="sm:min-w-56 sm:flex-1" tone="muted">
            {translate('subscriptionRequired')}
          </InlineMessage>
          {selection ? (
            <Button
              variant={ButtonVariant.SECONDARY}
              size={ButtonSize.SM}
              onClick={() => setDetailsItem(selection)}
            >
              {translate('actions.preview', { name: selection.title })}
            </Button>
          ) : null}
          <Button size={ButtonSize.SM} asChild withWrapper={false}>
            <Link href={subscriptionHref}>
              {translate('actions.manageSubscription')}
            </Link>
          </Button>
        </div>
      ) : !isBootstrapping && actionError && !actionError.subscriptionScope ? (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <InlineMessage tone="error">
            {actionError.detail ?? translate(`errors.${actionError.key}`)}
          </InlineMessage>
          {actionError.key === 'bootstrap' && templateId ? (
            <Button
              variant={ButtonVariant.SECONDARY}
              size={ButtonSize.SM}
              onClick={retryBootstrap}
            >
              {translate('actions.tryAgain')}
            </Button>
          ) : null}
        </div>
      ) : null}

      <div
        className="flex min-w-0 flex-col gap-4"
        data-testid="templates-content"
      >
        <span
          className="sr-only"
          aria-live="polite"
          aria-atomic="true"
          data-testid="workflow-template-result-count"
        >
          {!isAllLoading && !isFeaturedLoading && !hasLoadFailure
            ? translate('templateCount', {
                count: visibleItems.length + featuredItems.length,
              })
            : null}
        </span>
        {!isBootstrapping && typeTiles.length >= MIN_TYPE_TILES ? (
          <section
            aria-label={translate('sections.browseByType')}
            data-testid="templates-browse-section"
            className="flex items-center gap-2 overflow-x-auto pb-1"
          >
            {categoryOptions.map((option) => {
              const active = selectedCategory === option.id;
              return (
                <Toggle
                  key={option.id}
                  size="sm"
                  className="shrink-0 rounded-lg bg-muted px-3 text-xs data-[state=on]:bg-foreground data-[state=on]:text-background"
                  aria-label={option.label}
                  pressed={active}
                  data-testid={
                    option.id === 'all'
                      ? undefined
                      : 'workflow-template-type-tile'
                  }
                  onPressedChange={() =>
                    dispatch({ type: 'SET_CATEGORY', category: option.id })
                  }
                >
                  {option.label}
                </Toggle>
              );
            })}
          </section>
        ) : null}
        <CollectionSection
          title={translate('sections.featured')}
          itemCount={isFeaturedLoading ? 0 : featuredItems.length}
          error={
            !isBootstrapping && sourceStatus.featured === 'error'
              ? renderLoadError(['featured'])
              : undefined
          }
          data-testid="templates-featured-section"
        >
          <WorkflowGallery
            items={featuredItems}
            renderItem={renderTemplateCard}
          />
        </CollectionSection>

        <CollectionSection
          title={translate('sections.all')}
          itemCount={catalogItems.length}
          isLoading={isAllLoading}
          error={
            !isAllLoading && hasLoadFailure && catalogItems.length === 0
              ? renderLoadError(failedSources)
              : undefined
          }
          data-testid="templates-all-section"
        >
          {hasLoadFailure && !isAllLoading ? (
            <div role="alert">
              <Card padding={CardPadding.SM}>
                <p className="text-sm text-muted-foreground">
                  {renderLoadError(failedSources)}
                </p>
              </Card>
            </div>
          ) : null}
          <WorkflowGallery
            items={visibleItems}
            renderItem={renderTemplateCard}
            isLoading={isAllLoading}
            emptyState={
              <div className="flex min-h-[240px] flex-col items-center justify-center gap-2 text-center">
                <p className="text-sm text-foreground/50">
                  {translate('noMatches')}
                </p>
                <Button
                  variant={ButtonVariant.SECONDARY}
                  onClick={clearFilters}
                >
                  {translate('clearFilters')}
                </Button>
              </div>
            }
            data-testid="templates-all-collection"
          />
        </CollectionSection>

        {isCatalogEmpty ? (
          <EmptyState title={translate('emptyCatalog')} />
        ) : null}
      </div>
      <WorkflowTemplateDetailsPanel
        actionLabel={translate('actions.useTemplate')}
        categoryLabel={
          detailsItem?.category
            ? categoryLabel(detailsItem.category, translate)
            : ''
        }
        changeSummary={detailsItem?.changeSummary}
        description={detailsItem?.description ?? ''}
        href={
          !previewOnly || detailsItem?.systemEntry?.installedWorkflowId
            ? detailsItem?.href
            : undefined
        }
        isInstalling={
          detailsItem?.featuredWorkflowId
            ? detailsItem.featuredWorkflowId === copyingFeaturedWorkflowId
            : detailsItem?.systemEntry?.canonicalId === installingCanonicalId
        }
        id={detailsItem?.id ?? null}
        onClose={() => setDetailsItem(null)}
        onInstall={detailsInstallAction(detailsItem)}
        preview={
          detailsItem
            ? {
                previewId: detailsItem.id,
                edges: detailsItem.edges,
                exampleOutput: detailsItem.exampleOutput,
                name: detailsItem.title,
                nodes: detailsItem.nodes,
              }
            : undefined
        }
        scheduleLabel={
          detailsItem ? cadenceLabel(detailsItem.schedule, translate) : null
        }
        sourceLabel={detailsItem ? sourceLabel(detailsItem.source) : ''}
        title={detailsItem?.title ?? ''}
      />
    </Container>
  );
}

export default function WorkflowTemplatesPage() {
  return (
    <Suspense fallback={null}>
      <WorkflowTemplatesPageContent />
    </Suspense>
  );
}
