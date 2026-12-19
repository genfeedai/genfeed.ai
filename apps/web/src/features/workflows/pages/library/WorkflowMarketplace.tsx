'use client';

import { ButtonSize, ButtonVariant, CardEmptySize } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import CollectionCarouselSection from '@ui/collection/CollectionCarouselSection';
import CollectionList from '@ui/collection/CollectionList';
import CollectionSection from '@ui/collection/CollectionSection';
import { ListRow } from '@ui/lists/list-row/ListRow';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useWorkflowTemplateCatalog } from '../templates/useWorkflowTemplateCatalog';
import { useWorkflowTemplateItems } from '../templates/useWorkflowTemplateItems';
import { useWorkflowTemplatesPage } from '../templates/useWorkflowTemplatesPage';
import WorkflowTemplateCardPreview from '../templates/WorkflowTemplateCardPreview';
import WorkflowTemplateLoadError from '../templates/WorkflowTemplateLoadError';
import WorkflowTemplateNotice from '../templates/WorkflowTemplateNotice';
import WorkflowTemplateSearch from '../templates/WorkflowTemplateSearch';
import {
  cadenceLabel,
  categoryLabel,
} from '../templates/workflow-template-catalog';
import { DATA_SOURCES } from '../templates/workflow-template-state';
import type { CatalogItem } from '../templates/workflow-template-types';
import { workflowTemplatesTabPath } from '../workflow-library-tabs';

const FEATURED_COUNT = 4;
const LOADING_ROWS = 5;

/** The template catalog as a short pick list, for the Add workflow dialog. */
export default function WorkflowMarketplace() {
  const translate = useTranslations('common.automation.workflows.creation');
  const translateTemplates = useTranslations('pages.workflows.templates');
  const {
    state,
    previewOnly,
    subscriptionHref,
    dispatch,
    href,
    setDetailsItem,
    loadSources,
    installSystemEntry,
    copyFeaturedWorkflow,
  } = useWorkflowTemplatesPage({ navigation: 'push' });
  const {
    sourceStatus,
    selectedCategory,
    selectedSource,
    searchQuery,
    actionError,
    installingCanonicalId,
    copyingFeaturedWorkflowId,
  } = state;
  const {
    catalogItems,
    categories,
    featuredItems: pinnedItems,
    isAllLoading,
    isFeaturedLoading,
    visibleItems,
  } = useWorkflowTemplateCatalog(state, href);
  const { renderPrimaryAction } = useWorkflowTemplateItems({
    previewOnly,
    copyingFeaturedWorkflowId,
    installingCanonicalId,
    copyFeaturedWorkflow,
    installSystemEntry,
    setDetailsItem,
  });

  const isLoading = isAllLoading || isFeaturedLoading;
  const hasQuery = searchQuery.trim() !== '';
  // Pinned workflows lead; without any, the top of the catalog does. A search
  // lists every match in one place.
  const featuredItems =
    hasQuery || isLoading
      ? []
      : pinnedItems.length > 0
        ? pinnedItems
        : visibleItems.slice(0, FEATURED_COUNT);
  const featuredIds = new Set(featuredItems.map((item) => item.id));
  const listedItems = isLoading
    ? []
    : [...(hasQuery ? pinnedItems : []), ...visibleItems].filter(
        (item) => !featuredIds.has(item.id),
      );
  const failedSources = DATA_SOURCES.filter(
    (source) => sourceStatus[source] === 'error',
  );
  const isEmpty =
    !isLoading && featuredItems.length === 0 && listedItems.length === 0;
  const hasNothingToOffer =
    catalogItems.length === 0 && state.featured.length === 0;

  const clearFilters = () => dispatch({ type: 'CLEAR_FILTERS' });

  function factLine(item: CatalogItem): string {
    return [
      item.category ? categoryLabel(item.category, translateTemplates) : null,
      cadenceLabel(item.schedule, translateTemplates),
    ]
      .filter(Boolean)
      .join(' · ');
  }

  function renderPreview(item: CatalogItem) {
    return (
      <WorkflowTemplateCardPreview
        edges={item.edges}
        exampleOutput={item.exampleOutput}
        name={item.title}
        nodes={item.nodes}
        previewId={item.id}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6" data-testid="workflow-marketplace">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <WorkflowTemplateSearch
          categories={categories}
          onCategoryChange={(category) =>
            dispatch({ type: 'SET_CATEGORY', category })
          }
          onClear={clearFilters}
          onSearch={(value) =>
            dispatch({ type: 'SET_SEARCH', searchQuery: value })
          }
          onSourceChange={(source) => dispatch({ type: 'SET_SOURCE', source })}
          searchQuery={searchQuery}
          selectedCategory={selectedCategory}
          selectedSource={selectedSource}
        />
        <Button
          asChild
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <Link href={href(workflowTemplatesTabPath())}>
            {translate('browseTemplates')}
          </Link>
        </Button>
      </div>

      <WorkflowTemplateNotice
        actionError={actionError}
        isPreviewOnly={previewOnly}
        subscriptionHref={subscriptionHref}
      />

      {!isLoading && failedSources.length > 0 ? (
        <div className="text-sm text-muted-foreground" role="alert">
          <WorkflowTemplateLoadError
            onRetry={(sources) => void loadSources(sources)}
            sources={failedSources}
          />
        </div>
      ) : null}

      {isLoading ? (
        <div
          aria-busy="true"
          className="flex flex-col gap-2"
          data-testid="workflow-marketplace-loading"
        >
          {Array.from({ length: LOADING_ROWS }).map((_, index) => (
            <Skeleton
              // biome-ignore lint/suspicious/noArrayIndexKey: Fixed loading slots have positional identity.
              key={index}
              className="h-20 w-full"
              variant="rounded"
            />
          ))}
        </div>
      ) : null}

      <CollectionCarouselSection
        gap="md"
        data-testid="workflow-marketplace-featured"
        itemCount={featuredItems.length}
        title={translateTemplates('sections.featured')}
      >
        {featuredItems.map((item) => (
          <Card
            key={item.id}
            bodyClassName="flex h-full flex-col gap-3"
            className="w-64 shrink-0"
            data-testid="workflow-marketplace-card"
          >
            {renderPreview(item)}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="truncate text-sm font-medium">{item.title}</p>
              <p className="line-clamp-2 text-xs text-muted-foreground">
                {item.description}
              </p>
            </div>
            {renderPrimaryAction(item)}
          </Card>
        ))}
      </CollectionCarouselSection>

      {isEmpty && (!hasNothingToOffer || failedSources.length === 0) ? (
        <EmptyState
          actions={
            hasNothingToOffer ? undefined : (
              <Button
                label={translateTemplates('clearFilters')}
                onClick={clearFilters}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              />
            )
          }
          size={CardEmptySize.SM}
          title={translateTemplates(
            hasNothingToOffer ? 'emptyCatalog' : 'noMatches',
          )}
        />
      ) : null}

      <CollectionSection
        data-testid="workflow-marketplace-list"
        itemCount={listedItems.length}
        title={translate(
          featuredItems.length > 0 ? 'moreWorkflows' : 'allWorkflows',
        )}
      >
        <CollectionList>
          {listedItems.map((item) => (
            <ListRow
              key={item.id}
              data-testid="workflow-marketplace-row"
              density="compact"
              description={item.description}
              leading={
                <div className="w-16 shrink-0 sm:w-28">
                  {renderPreview(item)}
                </div>
              }
              meta={factLine(item)}
              title={<span className="whitespace-normal">{item.title}</span>}
              trailing={renderPrimaryAction(item)}
            />
          ))}
        </CollectionList>
      </CollectionSection>
    </div>
  );
}
