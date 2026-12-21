'use client';
import { ButtonSize, ButtonVariant, CardPadding } from '@genfeedai/contracts';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Card from '@ui/card/Card';
import CollectionSection from '@ui/collection/CollectionSection';
import Masonry from '@ui/display/masonry/Masonry';
import Container from '@ui/layout/container/Container';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import type { DataSource } from '@/features/workflows/props/workflow-templates-page.props';
import { workflowCollectionHeaderTabs } from '../workflow-library-tabs';
import { useWorkflowTemplateCatalog } from './useWorkflowTemplateCatalog';
import { useWorkflowTemplateItems } from './useWorkflowTemplateItems';
import { useWorkflowTemplatesPage } from './useWorkflowTemplatesPage';
import WorkflowTemplateCategories from './WorkflowTemplateCategories';
import { WorkflowTemplateDetailsPanel } from './WorkflowTemplateDetailsPanel';
import WorkflowTemplateLoadError from './WorkflowTemplateLoadError';
import WorkflowTemplateNotice from './WorkflowTemplateNotice';
import WorkflowTemplateSearch from './WorkflowTemplateSearch';
import { cadenceLabel, categoryLabel } from './workflow-template-catalog';
import { DATA_SOURCES } from './workflow-template-state';

const MIN_CATEGORIES = 2;
const LOADING_TILES = 12;

function WorkflowTemplatesSkeleton() {
  return (
    <Masonry>
      {Array.from({ length: LOADING_TILES }).map((_, index) => (
        <Skeleton
          // biome-ignore lint/suspicious/noArrayIndexKey: Fixed loading slots have positional identity.
          key={index}
          className="aspect-[4/5] w-full rounded-card"
          variant="rounded"
        />
      ))}
    </Masonry>
  );
}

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
  const { sourceLabel, renderTemplateTile, detailsInstallAction } =
    useWorkflowTemplateItems({
      previewOnly,
      copyingFeaturedWorkflowId,
      installingCanonicalId,
      copyFeaturedWorkflow: page.copyFeaturedWorkflow,
      installSystemEntry: page.installSystemEntry,
      setDetailsItem,
    });
  const {
    catalogItems,
    categories,
    failedSources,
    featuredItems,
    isAllLoading,
    isAnySourceLoading,
    isFeaturedLoading,
    visibleItems,
  } = useWorkflowTemplateCatalog(state, href);
  const hasLoadFailure = failedSources.length > 0;
  const hasCategories = isAllLoading || categories.length >= MIN_CATEGORIES;

  function renderLoadError(sources: readonly DataSource[]) {
    return (
      <WorkflowTemplateLoadError
        onRetry={(failed) => void loadSources(failed)}
        sources={sources}
      />
    );
  }

  const clearFilters = () => dispatch({ type: 'CLEAR_FILTERS' });

  const catalogChrome = {
    headerTabs: workflowCollectionHeaderTabs(href),
    label: translateWorkflows('library.title'),
    leading: (
      <WorkflowTemplateSearch
        onClear={clearFilters}
        onSearch={(value) =>
          dispatch({ type: 'SET_SEARCH', searchQuery: value })
        }
        onSourceChange={(source) => dispatch({ type: 'SET_SOURCE', source })}
        searchQuery={searchQuery}
        selectedCategory={selectedCategory}
        selectedSource={selectedSource}
      />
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
      <div className="mb-4 empty:hidden">
        <WorkflowTemplateNotice
          actionError={isBootstrapping ? null : actionError}
          errorAction={
            actionError?.key === 'bootstrap' && templateId ? (
              <Button
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.SM}
                onClick={retryBootstrap}
              >
                {translate('actions.tryAgain')}
              </Button>
            ) : null
          }
          isPreviewOnly={previewOnly}
          previewAction={
            selection ? (
              <Button
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.SM}
                onClick={() => setDetailsItem(selection)}
              >
                {translate('actions.preview', { name: selection.title })}
              </Button>
            ) : null
          }
          subscriptionHref={subscriptionHref}
        />
      </div>

      <div
        className={
          hasCategories
            ? 'grid gap-6 xl:grid-cols-[minmax(13rem,14rem)_minmax(0,1fr)]'
            : undefined
        }
      >
        {hasCategories ? (
          <WorkflowTemplateCategories
            categories={categories}
            isLoading={isAllLoading}
            onSelect={(category) =>
              dispatch({ type: 'SET_CATEGORY', category })
            }
            selectedCategory={selectedCategory}
            totalCount={catalogItems.length}
          />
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
            <Masonry>{featuredItems.map(renderTemplateTile)}</Masonry>
          </CollectionSection>

          <CollectionSection
            title={
              selectedCategory === 'all'
                ? translate('sections.all')
                : categoryLabel(selectedCategory, translate)
            }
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
            {isAllLoading ? (
              <WorkflowTemplatesSkeleton />
            ) : visibleItems.length > 0 ? (
              <div data-testid="templates-all-collection">
                <Masonry>{visibleItems.map(renderTemplateTile)}</Masonry>
              </div>
            ) : (
              <EmptyState
                surface="card"
                title={translate('noMatches')}
                actions={
                  <Button
                    variant={ButtonVariant.SECONDARY}
                    onClick={clearFilters}
                  >
                    {translate('clearFilters')}
                  </Button>
                }
              />
            )}
          </CollectionSection>

          {isCatalogEmpty ? (
            <EmptyState surface="card" title={translate('emptyCatalog')} />
          ) : null}
        </div>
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
