'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { CollectionOverflowAction } from '@genfeedai/props/ui/collection/collection.props';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import Container from '@ui/layout/container/Container';
import SelectionToolbar from '@ui/lists/selection-toolbar/SelectionToolbar';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import PaginationStepper from '@ui/navigation/pagination/PaginationStepper';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import {
  CalendarClock,
  Copy,
  Pause,
  Plus,
  Star,
  StarOff,
  Trash2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { WorkflowScheduleDialog } from '@/features/workflows/components/schedule/WorkflowScheduleDialog';
import {
  isCanonicalSystemWorkflow,
  type WorkflowSummary,
} from '@/features/workflows/services/workflow-api';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import WorkflowGallery from '../WorkflowGallery';
import { workflowCollectionHeaderTabs } from '../workflow-library-tabs';
import AddWorkflowDialog from './AddWorkflowDialog';
import EmptyWorkflowState from './EmptyWorkflowState';
import { useWorkflowLibraryHighlights } from './useWorkflowLibraryHighlights';
import { useWorkflowLibraryPage } from './useWorkflowLibraryPage';
import WorkflowLibraryRow from './WorkflowLibraryRow';
import {
  isRecentSectionVisible,
  selectRecentWorkflows,
} from './workflow-library-sections';

export default function WorkflowLibraryPage() {
  const translate = useTranslations('common.automation.workflows');
  const highlights = useWorkflowLibraryHighlights();
  const {
    href,
    isConnected,
    isCapable,
    workflows,
    isLoading,
    error,
    searchInput,
    setSearchInput,
    loadWorkflows,
    handleDuplicate,
    handleDelete,
    handleToggleSchedule,
    handleDisableSelected,
    applyScheduleUpdate,
    selectedIds,
    toggleSelected,
    clearSelection,
    pagination,
    setPage,
  } = useWorkflowLibraryPage({
    relatedWorkflows: [
      ...highlights.favorites.items,
      ...highlights.mostUsed.items,
    ],
    onWorkflowUpdated: highlights.updateWorkflow,
    onWorkflowRemoved: highlights.removeWorkflow,
  });
  const isDesktopShell = useIsDesktopClient();
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [schedulingWorkflowId, setSchedulingWorkflowId] = useState<
    string | null
  >(null);

  const isInitialLoading = isLoading && workflows.length === 0;
  const isEmpty =
    !isLoading &&
    !error &&
    workflows.length === 0 &&
    !searchInput &&
    !highlights.favorites.isLoading &&
    !highlights.mostUsed.isLoading &&
    !highlights.favorites.hasError &&
    !highlights.mostUsed.hasError &&
    highlights.favorites.items.length === 0 &&
    highlights.mostUsed.items.length === 0;
  const isCloudStateVisible = isDesktopShell && isCapable && isConnected;
  const recentWorkflows =
    !error &&
    isRecentSectionVisible({
      page: pagination.page,
      searchInput,
      workflowCount: workflows.length,
    })
      ? selectRecentWorkflows(
          workflows.filter(
            (workflow) => !highlights.favoriteIds.includes(workflow.id),
          ),
        )
      : [];

  const [section, setSection] = useState('all');
  const sections = [
    {
      id: 'all',
      title: translate('library.sectionAll'),
      items: workflows,
      isLoading: isInitialLoading,
      hasError: Boolean(error),
    },
    {
      id: 'favorites',
      title: translate('library.sectionFavorites'),
      ...highlights.favorites,
    },
    {
      id: 'most-used',
      title: translate('library.sectionMostUsed'),
      ...highlights.mostUsed,
    },
    {
      id: 'recent',
      title: translate('library.sectionRecent'),
      items: recentWorkflows,
      isLoading: false,
      hasError: false,
    },
  ].filter(
    (item) =>
      item.id === 'all' ||
      (!searchInput &&
        (item.items.length > 0 || item.hasError || item.isLoading)),
  );
  const activeSection =
    sections.find((item) => item.id === section) ?? sections[0];
  const isTeam = activeSection.id === 'most-used';

  function getWorkflowHref(workflowId: string): string {
    return href(`${APP_ROUTES.AUTOMATION.WORKFLOWS}/${workflowId}`);
  }

  function getOverflowActions(
    workflow: WorkflowSummary,
    isSystemWorkflow: boolean,
  ): CollectionOverflowAction[] {
    const actions: CollectionOverflowAction[] = [
      {
        icon: highlights.favoriteIds.includes(workflow.id) ? (
          <StarOff className="size-4" />
        ) : (
          <Star className="size-4" />
        ),
        id: 'favorite',
        label: translate(
          highlights.favoriteIds.includes(workflow.id)
            ? 'library.removeFavorite'
            : 'library.addFavorite',
        ),
        isDisabled:
          highlights.isSavingFavorite ||
          highlights.favorites.isLoading ||
          highlights.favorites.hasError,
        onSelect: () => {
          void highlights.toggleFavorite(workflow);
        },
      },
      {
        icon: <CalendarClock className="size-4" />,
        id: 'schedule',
        label: translate('actions.schedule'),
        onSelect: () => setSchedulingWorkflowId(workflow.id),
      },
    ];

    if (workflow.schedule && workflow.isScheduleEnabled) {
      actions.push({
        icon: <Pause className="size-4" />,
        id: 'disable-schedule',
        label: translate('actions.disableSchedule'),
        onSelect: () => {
          void handleToggleSchedule(workflow.id, false);
        },
      });
    }

    actions.push({
      icon: <Copy className="size-4" />,
      id: 'duplicate',
      label: translate('actions.duplicate'),
      onSelect: () => {
        void handleDuplicate(workflow.id);
      },
    });

    if (!isSystemWorkflow) {
      actions.push({
        icon: <Trash2 className="size-4" />,
        id: 'delete',
        isDestructive: true,
        label: translate('actions.delete'),
        onSelect: () => {
          void handleDelete(workflow.id);
        },
      });
    }

    return actions;
  }

  function getItemProps(workflow: WorkflowSummary, isReadOnly = false) {
    const isSystemWorkflow = isCanonicalSystemWorkflow(workflow);

    return {
      isCloudStateVisible,
      isReadOnly,
      isSelected: selectedIds.has(workflow.id),
      isSystemWorkflow,
      onToggleSchedule: (isEnabled: boolean) => {
        void handleToggleSchedule(workflow.id, isEnabled);
      },
      onToggleSelected: () => toggleSelected(workflow.id),
      openHref: getWorkflowHref(workflow.id),
      overflowActions: getOverflowActions(workflow, isSystemWorkflow).filter(
        (action) =>
          !isReadOnly ||
          (action.id === 'favorite' &&
            highlights.favoriteIds.includes(workflow.id)),
      ),
      workflow,
    };
  }

  const libraryChrome = {
    headerTabs: workflowCollectionHeaderTabs(href),
    label: translate('library.title'),
    leading: (
      <SearchField
        onSearch={(value) => {
          setSection('all');
          setSearchInput(value);
        }}
        placeholder={translate('library.searchPlaceholder')}
        value={searchInput}
      >
        {sections.length > 1 ? (
          <FilterMenu
            facets={[
              {
                defaultValue: 'all',
                key: 'section',
                label: translate('library.sectionsLabel'),
                onChange: (id) => {
                  clearSelection();
                  setSection(id);
                },
                options: sections.map(({ id, title }) => ({
                  label: title,
                  value: id,
                })),
                selection: 'single',
                value: activeSection.id,
              },
            ]}
            isAttached
            onClear={() => {
              clearSelection();
              setSection('all');
            }}
          />
        ) : null}
      </SearchField>
    ),
    refresh: (
      <ButtonRefresh
        isRefreshing={isLoading}
        onClick={() => {
          highlights.reload();
          void loadWorkflows();
        }}
      />
    ),
    right: (
      <div className="flex items-center gap-2">
        {isEmpty ? null : (
          <Button
            icon={<Plus className="size-4" />}
            label={translate('library.newWorkflow')}
            onClick={() => setIsAddOpen(true)}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
          />
        )}
      </div>
    ),
    titleVisibility: 'sr-only' as const,
  };

  const errorState = error ? (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <InlineMessage as="span" tone="error">
        {error}
      </InlineMessage>
      <Button
        label={translate('actions.retry')}
        onClick={() => {
          void loadWorkflows();
        }}
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
      />
    </div>
  ) : null;

  const addDialog = (
    <AddWorkflowDialog isOpen={isAddOpen} onOpenChange={setIsAddOpen} />
  );

  if (isEmpty) {
    return (
      <Container {...libraryChrome}>
        <EmptyWorkflowState onCreate={() => setIsAddOpen(true)} />
        {addDialog}
      </Container>
    );
  }

  return (
    <Container {...libraryChrome}>
      <div className="flex min-w-0 flex-col gap-4">
        <SelectionToolbar
          count={selectedIds.size}
          label={translate('library.selectedCount', {
            count: selectedIds.size,
          })}
          clearLabel={translate('library.clearSelection')}
          onClear={clearSelection}
        >
          <Button
            variant={ButtonVariant.SECONDARY}
            onClick={() => {
              void handleDisableSelected();
            }}
          >
            <Pause className="size-4" />
            {translate('library.disableSelected')}
          </Button>
        </SelectionToolbar>

        <section
          aria-label={activeSection.title}
          data-testid={`workflow-section-${activeSection.id}`}
        >
          {activeSection.hasError ? (
            <div role="alert">
              {activeSection.id === 'all' ? (
                errorState
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <span>{translate('library.sectionError')}</span>
                  <Button
                    label={translate('actions.retry')}
                    onClick={highlights.reload}
                    size={ButtonSize.SM}
                    variant={ButtonVariant.SECONDARY}
                  />
                </div>
              )}
            </div>
          ) : (
            <WorkflowGallery<WorkflowSummary>
              items={activeSection.items}
              data-testid={
                activeSection.isLoading ? 'library-skeleton' : 'library-content'
              }
              isLoading={activeSection.isLoading}
              renderItem={(workflow) => (
                <WorkflowLibraryRow
                  {...getItemProps(workflow, isTeam)}
                  executionCount={
                    isTeam && 'executionCount' in workflow
                      ? Number(workflow.executionCount)
                      : undefined
                  }
                />
              )}
            />
          )}
        </section>

        {!isLoading && !error && workflows.length === 0 && searchInput ? (
          <div className="flex min-h-[200px] flex-col items-center justify-center gap-2 text-center">
            <p className="text-sm text-foreground/50">
              {translate('library.noMatching', { search: searchInput })}
            </p>
          </div>
        ) : null}

        {activeSection.id === 'all' && pagination.pages > 1 ? (
          <PaginationStepper
            hasNext={pagination.page < pagination.pages}
            hasPrevious={pagination.page > 1}
            nextLabel={translate('library.next')}
            onNext={() =>
              setPage(Math.min(pagination.pages, pagination.page + 1))
            }
            onPrevious={() => setPage(Math.max(1, pagination.page - 1))}
            previousLabel={translate('library.previous')}
            status={translate('library.pageStatus', {
              page: pagination.page,
              pages: pagination.pages,
            })}
          />
        ) : null}
      </div>

      {addDialog}
      {schedulingWorkflowId ? (
        <WorkflowScheduleDialog
          isOpen
          onOpenChange={(open) => {
            if (!open) {
              setSchedulingWorkflowId(null);
            }
          }}
          onSaved={applyScheduleUpdate}
          workflowId={schedulingWorkflowId}
        />
      ) : null}
    </Container>
  );
}
