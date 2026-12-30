'use client';
import type {
  IImage,
  IIngredient,
  IVideo,
} from '@genfeedai/contracts/interfaces';
import { getMediaMasonrySpan } from '@genfeedai/hooks/ui/use-masonry-grid/masonry-windowing.util';
import { Video } from '@genfeedai/models/ingredients/video.model';
import { resolveIngredientAspectRatio } from '@genfeedai/utils/media/ingredient-aspect-ratio.util';
import { isVideoIngredient } from '@genfeedai/utils/media/ingredient-type.util';
import Masonry from '@ui/display/masonry/Masonry';
import {
  LazyMasonryImage,
  LazyMasonryVideo,
} from '@ui/lazy/masonry/LazyMasonry';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import { memo, useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import IngredientTileOverlays from '@/components/ingredients/ingredient-tile-overlays';
import type {
  IngredientMediaTileProps,
  IngredientsMediaGridProps,
  IngredientsMediaGridSkeletonProps,
} from '@/props/content/ingredient.props';
import IngredientAudioTile from './IngredientAudioTile';
import IngredientTextTile from './IngredientTextTile';
import { getIngredientTileKind } from './ingredient-tile-kind.util';
import IngredientTimeGroupHeading from './ingredient-time-group-heading';
import { groupIngredientsByTime } from './ingredient-time-groups.util';

const NOOP = () => {};
const VIRTUALIZE_THRESHOLD = 24;
/** Column width for the side panel: two columns at its default width. */
export const SIDE_PANEL_COLUMN_WIDTH = 160;

function getIngredientKey(ingredient: IIngredient): string {
  return ingredient.id;
}

function getIngredientAspectRatio(ingredient: IIngredient): string | undefined {
  if (getIngredientTileKind(ingredient)) {
    return undefined;
  }
  return resolveIngredientAspectRatio(ingredient);
}

function getIngredientSpan(ingredient: IIngredient): number {
  return getMediaMasonrySpan(
    isVideoIngredient(ingredient),
    getIngredientAspectRatio(ingredient),
  );
}

export function IngredientsMediaGridSkeleton({
  count = 12,
  minColumnWidth,
}: IngredientsMediaGridSkeletonProps) {
  return (
    <Masonry minColumnWidth={minColumnWidth}>
      {Array.from({ length: count }).map((_, index) => (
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

// A sidebar animation changes the masonry positions on every frame. Keep
// each tile's handlers stable while forwarding actions to the latest owner.
function useTileAction<Args extends unknown[], Result>(
  action: ((...args: Args) => Result) | undefined,
) {
  const latest = useRef(action);
  useLayoutEffect(() => {
    latest.current = action;
  }, [action]);
  const invoke = useCallback((...args: Args) => latest.current?.(...args), []);
  return action ? invoke : undefined;
}

const IngredientMediaTile = memo(function IngredientMediaTile({
  ingredient,
  isOriginBadgeHidden,
  onReviewUpdated,
  onConvertToPortrait,
  onConvertToVideo,
  onGenerateCaptions,
  onReverse,
  onMirror,
  isPortraiting,
  isGeneratingCaptions,
  isMirroring,
  isReversing,
  ...shared
}: IngredientMediaTileProps) {
  const videoModel = useMemo(
    () =>
      isVideoIngredient(ingredient) ? new Video(ingredient as IVideo) : null,
    [ingredient],
  );
  const tileKind = getIngredientTileKind(ingredient);

  const Tile = tileKind === 'audio' ? IngredientAudioTile : IngredientTextTile;
  const aspectRatio = tileKind
    ? undefined
    : resolveIngredientAspectRatio(ingredient);

  return (
    <div
      className="group relative"
      data-masonry-aspect-ratio={aspectRatio}
      style={aspectRatio ? { aspectRatio } : undefined}
    >
      {tileKind ? (
        <Tile
          ingredient={ingredient}
          isActionsEnabled={shared.isActionsEnabled}
          isSelected={shared.isSelected}
          onClickIngredient={shared.onClickIngredient}
          onRefresh={shared.onRefresh}
          onReprompt={shared.onReprompt}
          onToggleSelection={shared.onToggleSelection}
        />
      ) : videoModel ? (
        <LazyMasonryVideo
          {...shared}
          video={videoModel}
          isContainerHovered
          isGeneratingCaptions={isGeneratingCaptions}
          isPortraiting={isPortraiting}
          isMirroring={isMirroring}
          isReversing={isReversing}
          onReverse={onReverse}
          onMirror={onMirror}
          onPortraitVideo={onConvertToPortrait}
          onGenerateCaptions={onGenerateCaptions}
        />
      ) : (
        <LazyMasonryImage
          {...shared}
          image={ingredient as IImage}
          isContainerHovered
          onConvertToVideo={onConvertToVideo}
        />
      )}
      <IngredientTileOverlays
        ingredient={ingredient}
        isOriginBadgeHidden={isOriginBadgeHidden}
        isReviewEnabled={Boolean(shared.isActionsEnabled && onReviewUpdated)}
        onReviewUpdated={onReviewUpdated ?? NOOP}
      />
    </div>
  );
});

export default function IngredientsMediaGrid({
  emptyLabel = '',
  emptyDescription,
  emptyActions,
  items,
  isLoading,
  isActionsEnabled = false,
  isDragEnabled = false,
  isTimeGroupingEnabled = true,
  minColumnWidth,
  selectedIds = [],
  ...options
}: IngredientsMediaGridProps) {
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const tileOptions = {
    isActionsEnabled,
    isDragEnabled,
    isOriginBadgeHidden: options.isOriginBadgeHidden,
    onDeleteIngredient: useTileAction(options.onDeleteIngredient),
    onMarkArchived: useTileAction(options.onMarkArchived),
    onConvertToPortrait: useTileAction(options.onConvertToPortrait),
    onGenerateCaptions: useTileAction(options.onGenerateCaptions),
    onReverse: useTileAction(options.onReverse),
    onMirror: useTileAction(options.onMirror),
    onSeeDetails: useTileAction(options.onSeeDetails),
    onOpenFullSize: useTileAction(options.onOpenFullSize),
    onRename: useTileAction(options.onRename),
    onUpdateParent: useTileAction(options.onUpdateParent),
    onRefresh: useTileAction(options.onRefresh),
    onReviewUpdated: useTileAction(
      options.onReviewUpdated ?? options.onRefresh,
    ),
    onPublishIngredient: useTileAction(options.onPublishIngredient),
    onClickIngredient: useTileAction(options.onClickIngredient),
    onToggleSelection: useTileAction(options.onToggleSelection),
    isPortraiting: options.isPortraiting,
    isGeneratingCaptions: options.isGeneratingCaptions,
    isMirroring: options.isMirroring,
    isReversing: options.isReversing,
    onScopeChange: useTileAction(options.onScopeChange),
    onConvertToVideo: useTileAction(options.onConvertToVideo),
    onCopyPrompt: useTileAction(options.onCopyPrompt),
    onReprompt: useTileAction(options.onReprompt),
  };

  if (isLoading) {
    return <IngredientsMediaGridSkeleton minColumnWidth={minColumnWidth} />;
  }

  if (items.length === 0) {
    return (
      <EmptyState
        title={emptyLabel}
        description={emptyDescription}
        actions={emptyActions}
        className="w-full"
        preview="tiles"
      />
    );
  }

  const renderIngredient = (ingredient: IIngredient) => (
    <IngredientMediaTile
      {...tileOptions}
      ingredient={ingredient}
      isSelected={selectedIdSet.has(ingredient.id)}
    />
  );

  const timeGroups = isTimeGroupingEnabled
    ? groupIngredientsByTime(items)
    : null;

  const shouldVirtualize = items.length > VIRTUALIZE_THRESHOLD;

  const renderMasonry = (columnItems: IIngredient[]) => (
    <Masonry
      getItemAspectRatio={getIngredientAspectRatio}
      getItemKey={getIngredientKey}
      getItemSpan={getIngredientSpan}
      items={columnItems}
      minColumnWidth={minColumnWidth}
      renderItem={renderIngredient}
      virtualizeThreshold={shouldVirtualize ? 0 : VIRTUALIZE_THRESHOLD}
    />
  );

  if (!timeGroups) {
    return <div className="relative z-0">{renderMasonry(items)}</div>;
  }

  return (
    <div className="relative z-0 flex flex-col gap-6">
      {timeGroups.map((group) => (
        <section
          key={group.label}
          // The page body pads its top edge (py-5 / sm:py-6) so a plain grid
          // clears the topbar. The first group heading docks on that topbar
          // anyway, so it climbs back over the padding instead of leaving a
          // dead band above it before the first scroll.
          className="flex flex-col gap-3 first:-mt-5 sm:first:-mt-6"
        >
          <IngredientTimeGroupHeading
            count={group.items.length}
            label={group.label}
          />
          {renderMasonry(group.items)}
        </section>
      ))}
    </div>
  );
}
