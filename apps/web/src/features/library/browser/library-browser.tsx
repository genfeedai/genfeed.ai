'use client';

import { IngredientsProvider } from '@contexts/content/ingredients-context/ingredients-context';
import { IngredientsHeaderProvider } from '@contexts/content/ingredients-header-context/ingredients-header-context';
import {
  LIBRARY_SHELF_LABELS,
  LibraryPlace,
  LibraryShelf,
  PageScope,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Container from '@ui/layout/container/Container';
import { Library } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';
import { useLibraryTags } from '@/components/tags/library-tag-picker/use-library-tags';
import { useLibraryFolders } from '@/features/library/hooks/use-library-folders';
import { useLibrarySummary } from '@/features/library/hooks/use-library-summary';
import type { LibraryBrowserProps } from '@/features/library/props/library-browser.props';
import {
  ADMIN_LIBRARY_SORT_OPTIONS,
  LIBRARY_PLACE_COPY,
  LIBRARY_SORT_OPTIONS,
} from './library-browser.config';
import LibraryBrowserToolbar, {
  LibraryBrowserOverflowMenu,
  LibraryBrowserSearch,
} from './library-browser-toolbar';
import { useLibraryBrowser } from './use-library-browser';
import { useLibraryCharacterOptions } from './use-library-character-options';

/**
 * One browser behind every Library destination.
 *
 * The page hands in its place (All assets, Trash); Starred, Recent, shelves,
 * type and folder are query filters on top. The list itself is the existing
 * ingredients engine pointed at the unified `GET /ingredients` endpoint — the
 * redesign changes what gets asked for, not how results are rendered.
 *
 * `PageScope.SUPERADMIN` is the admin Library: every organization, narrowed by
 * the organization and brand pickers (`?organization=`, `?brand=`). It has the
 * type and the other filters, but no shelves, places, upload or tag manager.
 */
export default function LibraryBrowser({
  actions,
  place: pagePlace,
  seededOrigins,
  isStacked,
  preset,
  scope = PageScope.BRAND,
  children,
}: LibraryBrowserProps) {
  const {
    place,
    shelf,
    categories,
    characters,
    contextValue,
    folderId,
    handleCategoriesChange,
    handleCharactersChange,
    handleClearAllFilters,
    handleOriginsChange,
    handlePlaceChange,
    handleRefresh,
    handleReviewChange,
    handleSearchChange,
    handleSortChange,
    handleStatusChange,
    handleTagMatchChange,
    handleTagsChange,
    handleUpload,
    handleViewModeChange,
    isRefreshing,
    origins,
    review,
    search,
    sort,
    tagMatch,
    tags,
    viewMode,
  } = useLibraryBrowser({
    place: pagePlace,
    scope,
    seededOrigins,
    isStacked,
  });

  const isAdminScope = scope === PageScope.SUPERADMIN;

  // Character availability is resolved for one brand, so the filter belongs to
  // brand-scoped views only.
  const { brandId } = useCollectionScope();
  const { href } = useOrgUrl();
  const isAgentAvailable = useIsAppAvailable('agent');
  const reviewUnsortedHref =
    isAgentAvailable &&
    shelf === LibraryShelf.UNSORTED &&
    scope === PageScope.BRAND
      ? href(
          `${APP_ROUTES.AGENT.NEW}?agentMode=manual&prompt=${encodeURIComponent(`Use get_assets with shelf=unsorted and origin=GENERATED, paginating each supported media type for the current brand. Review those unsorted generated assets. Check the actual media against the approved brand kit, especially logo fidelity. Suggest approve/reject decisions with reasons and folders or tags for sorting. Use the available review tools; disclose any unavailable checks. Do not approve, reject, move, delete, publish, generate, or change learning settings. Return suggestions for me to review.`)}`,
        )
      : undefined;
  const { summary } = useLibrarySummary({ isEnabled: !isAdminScope });
  const { folders } = useLibraryFolders({
    isEnabled: !isAdminScope && Boolean(folderId),
  });
  const selectedFolder = useMemo(
    () =>
      !isAdminScope && folderId
        ? folders.find((folder) => folder.id === folderId)
        : undefined,
    [folderId, folders, isAdminScope],
  );
  const characterOptions = useLibraryCharacterOptions({
    brandId,
    isEnabled: scope === PageScope.BRAND,
  });

  // Tags are listed for one brand (its own plus organization-wide), never
  // across brands, so the filter can only offer what the list can match.
  const { tags: tagOptions } = useLibraryTags({
    brandId: brandId || undefined,
    isEnabled: !isAdminScope,
  });

  const [selectionSlot, setSelectionSlot] = useState<HTMLElement | null>(null);
  const [actionSlot, setActionSlot] = useState<HTMLElement | null>(null);
  const isRecoveryView =
    shelf === LibraryShelf.FAILED && scope === PageScope.BRAND;

  const destination = useMemo(() => {
    if (shelf) {
      return { label: LIBRARY_SHELF_LABELS[shelf] };
    }

    if (selectedFolder) {
      return { label: selectedFolder.label };
    }

    if (preset) {
      return { label: preset.label };
    }

    if (
      contextValue.activeTypeLabel &&
      (place === undefined || place === LibraryPlace.ASSETS)
    ) {
      return { label: contextValue.activeTypeLabel };
    }

    return { label: LIBRARY_PLACE_COPY[place ?? LibraryPlace.ASSETS].label };
  }, [contextValue.activeTypeLabel, place, preset, selectedFolder, shelf]);

  // Stable identities — an inline object here re-renders (and remounts) the
  // whole list on every parent pass.
  const headerContextValue = useMemo(
    () => ({
      actionSlot,
      hostsSelectionActions: true,
      selectionSlot,
    }),
    [actionSlot, selectionSlot],
  );

  return (
    <IngredientsHeaderProvider value={headerContextValue}>
      <IngredientsProvider value={contextValue}>
        <Container
          className="@container/library"
          icon={Library}
          isTopbarPinned
          label={destination.label}
          titleVisibility="sr-only"
          leading={
            <LibraryBrowserSearch
              categories={categories}
              characterOptions={characterOptions}
              characters={characters}
              isAdminScope={isAdminScope}
              onCategoriesChange={handleCategoriesChange}
              onCharactersChange={handleCharactersChange}
              onClearAllFilters={handleClearAllFilters}
              onOriginsChange={handleOriginsChange}
              onPlaceChange={handlePlaceChange}
              onReviewChange={handleReviewChange}
              onSearch={handleSearchChange}
              onSortChange={handleSortChange}
              onStatusChange={handleStatusChange}
              onTagMatchChange={handleTagMatchChange}
              onTagsChange={handleTagsChange}
              origins={origins}
              place={place}
              review={review}
              placeholder={
                isAdminScope
                  ? 'Search all assets'
                  : scope === PageScope.ORGANIZATION
                    ? 'Search organization assets'
                    : "Search this brand's assets"
              }
              search={search}
              shelf={shelf}
              shelfCounts={summary?.byShelf}
              sort={sort}
              sortOptions={[
                ...(isAdminScope
                  ? ADMIN_LIBRARY_SORT_OPTIONS
                  : LIBRARY_SORT_OPTIONS),
              ]}
              tagMatch={tagMatch}
              tagOptions={tagOptions}
              tags={tags}
              trashedCount={summary?.trashedCount}
            />
          }
          right={
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {actions}
              <LibraryBrowserToolbar
                isRecoveryView={isRecoveryView}
                onViewModeChange={handleViewModeChange}
                viewMode={viewMode}
              />
              {isRecoveryView ? (
                <div
                  className="empty:hidden"
                  ref={setActionSlot}
                  data-testid="library-recovery-action-slot"
                />
              ) : null}
            </div>
          }
          refresh={
            <ButtonRefresh
              isRefreshing={isRefreshing}
              onClick={handleRefresh}
            />
          }
          overflow={
            isAdminScope ? undefined : (
              <LibraryBrowserOverflowMenu
                reviewUnsortedHref={reviewUnsortedHref}
                onUpload={handleUpload}
              />
            )
          }
          topbarFooter={
            <div
              className="empty:hidden"
              data-testid="library-selection-slot"
              ref={setSelectionSlot}
            />
          }
        >
          {children}
        </Container>
      </IngredientsProvider>
    </IngredientsHeaderProvider>
  );
}
