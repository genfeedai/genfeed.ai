'use client';
import type {
  IImage,
  IIngredient,
  IVideo,
} from '@genfeedai/contracts/interfaces';
import { Video } from '@genfeedai/models/ingredients/video.model';
import { isVideoIngredient } from '@genfeedai/utils/media/ingredient-type.util';
import Masonry from '@ui/display/masonry/Masonry';
import {
  LazyMasonryImage,
  LazyMasonryVideo,
} from '@ui/lazy/masonry/LazyMasonry';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import { useMemo, useRef } from 'react';
import IngredientTileOverlays from '@/components/ingredients/ingredient-tile-overlays';
import type { IngredientsMediaGridProps } from '@/props/content/ingredient.props';
import IngredientAudioTile from './IngredientAudioTile';
import IngredientTextTile from './IngredientTextTile';
import { getIngredientTileKind } from './ingredient-tile-kind.util';
import IngredientTimeGroupHeading from './ingredient-time-group-heading';
import { groupIngredientsByTime } from './ingredient-time-groups.util';

const NOOP = () => {};
const VIRTUALIZE_THRESHOLD = 24;
const ASPECT_RATIO_PAIR_PATTERN =
  /^\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*$/;

function getIngredientKey(ingredient: IIngredient): string {
  return ingredient.id;
}

function getIngredientAspectRatio(ingredient: IIngredient): string | undefined {
  if (getIngredientTileKind(ingredient)) {
    return undefined;
  }
  return resolveIngredientAspectRatio(ingredient);
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Resolves a CSS `aspect-ratio` string (e.g. `"1080 / 1920"`) from stored
 * ingredient dimensions so the tile reserves its final height before media
 * bytes or lazy tile chunks load.
 */
export function resolveIngredientAspectRatio(
  ingredient: IIngredient,
): string | undefined {
  const metadata = ingredient.metadata as
    | { aspectRatio?: unknown; height?: unknown; width?: unknown }
    | undefined;
  if (isPositiveFinite(metadata?.width) && isPositiveFinite(metadata?.height)) {
    return `${metadata.width} / ${metadata.height}`;
  }

  const record = ingredient as unknown as {
    aspectRatio?: unknown;
    height?: unknown;
    width?: unknown;
  };
  if (isPositiveFinite(record.width) && isPositiveFinite(record.height)) {
    return `${record.width} / ${record.height}`;
  }

  const rawRatio = metadata?.aspectRatio ?? record.aspectRatio;
  if (isPositiveFinite(rawRatio)) {
    return `${rawRatio}`;
  }
  if (typeof rawRatio === 'string') {
    const match = ASPECT_RATIO_PAIR_PATTERN.exec(rawRatio);
    if (match) {
      const width = Number(match[1]);
      const height = Number(match[2]);
      if (isPositiveFinite(width) && isPositiveFinite(height)) {
        return `${width} / ${height}`;
      }
    }
  }

  return undefined;
}

export function IngredientsMediaGridSkeleton() {
  return (
    <Masonry>
      {Array.from({ length: 12 }).map((_, index) => (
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

export default function IngredientsMediaGrid({
  emptyLabel = '',
  emptyActions,
  items,
  isLoading,
  isActionsEnabled = false,
  isDragEnabled = false,
  isTimeGroupingEnabled = true,
  selectedIds = [],
  onDeleteIngredient,
  onMarkArchived,
  onConvertToPortrait,
  onGenerateCaptions,
  onReverse,
  onMirror,
  onSeeDetails,
  onRename,
  onUpdateParent,
  onRefresh,
  onReviewUpdated,
  onPublishIngredient,
  onClickIngredient,
  onToggleSelection,
  isPortraiting,
  isGeneratingCaptions,
  isMirroring,
  isReversing,
  onScopeChange,
  onConvertToVideo,
  onCopyPrompt,
  onReprompt,
}: IngredientsMediaGridProps) {
  const videoModelCacheRef = useRef(new WeakMap<IIngredient, Video>());
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const videoModels = useMemo(() => {
    const cache = videoModelCacheRef.current;
    const models = new Map<string, Video>();
    for (const item of items) {
      if (isVideoIngredient(item)) {
        let model = cache.get(item);
        if (!model) {
          model = new Video(item as IVideo);
          cache.set(item, model);
        }
        models.set(item.id, model);
      }
    }
    return models;
  }, [items]);

  if (isLoading) {
    return <IngredientsMediaGridSkeleton />;
  }

  if (items.length === 0) {
    return (
      <EmptyState
        title={emptyLabel}
        actions={emptyActions}
        className="w-full"
        preview="tiles"
      />
    );
  }

  const reviewHandler = onReviewUpdated ?? onRefresh;
  const isReviewEnabled = isActionsEnabled && Boolean(reviewHandler);

  const renderIngredient = (ingredient: IIngredient) => {
    const isSelected = selectedIdSet.has(ingredient.id);

    const tileKind = getIngredientTileKind(ingredient);

    if (tileKind) {
      const Tile =
        tileKind === 'audio' ? IngredientAudioTile : IngredientTextTile;

      return (
        <div key={ingredient.id} className="group relative">
          <Tile
            ingredient={ingredient}
            isActionsEnabled={isActionsEnabled}
            isSelected={isSelected}
            onClickIngredient={onClickIngredient}
            onRefresh={onRefresh}
            onReprompt={onReprompt}
            onToggleSelection={onToggleSelection}
          />
          <IngredientTileOverlays
            ingredient={ingredient}
            isReviewEnabled={isReviewEnabled}
            onReviewUpdated={reviewHandler ?? NOOP}
          />
        </div>
      );
    }

    const aspectRatio = resolveIngredientAspectRatio(ingredient);
    const tileStyle = aspectRatio ? { aspectRatio } : undefined;

    if (isVideoIngredient(ingredient)) {
      const videoModel =
        videoModels.get(ingredient.id) ?? new Video(ingredient as IVideo);
      return (
        <div
          key={ingredient.id}
          className="group relative"
          data-masonry-aspect-ratio={aspectRatio}
          style={tileStyle}
        >
          <LazyMasonryVideo
            video={videoModel}
            isSelected={isSelected}
            isActionsEnabled={isActionsEnabled}
            isDragEnabled={isDragEnabled}
            isGeneratingCaptions={isGeneratingCaptions}
            isPortraiting={isPortraiting}
            isMirroring={isMirroring}
            isReversing={isReversing}
            isContainerHovered={true}
            onDeleteIngredient={onDeleteIngredient}
            onPublishIngredient={onPublishIngredient}
            onCopyPrompt={onCopyPrompt}
            onReprompt={onReprompt}
            onMarkArchived={onMarkArchived}
            onSeeDetails={onSeeDetails}
            onRename={onRename}
            onReverse={onReverse}
            onMirror={onMirror}
            onUpdateParent={onUpdateParent}
            onRefresh={onRefresh}
            onClickIngredient={onClickIngredient}
            onToggleSelection={onToggleSelection}
            onScopeChange={onScopeChange}
            onPortraitVideo={onConvertToPortrait}
            onGenerateCaptions={onGenerateCaptions}
          />
          <IngredientTileOverlays
            ingredient={ingredient}
            isReviewEnabled={isReviewEnabled}
            onReviewUpdated={reviewHandler ?? NOOP}
          />
        </div>
      );
    }

    return (
      <div
        key={ingredient.id}
        className="group relative"
        data-masonry-aspect-ratio={aspectRatio}
        style={tileStyle}
      >
        <LazyMasonryImage
          image={ingredient as IImage}
          isSelected={isSelected}
          isActionsEnabled={isActionsEnabled}
          isDragEnabled={isDragEnabled}
          isContainerHovered={true}
          onDeleteIngredient={onDeleteIngredient}
          onPublishIngredient={onPublishIngredient}
          onCopyPrompt={onCopyPrompt}
          onReprompt={onReprompt}
          onMarkArchived={onMarkArchived}
          onSeeDetails={onSeeDetails}
          onRename={onRename}
          onUpdateParent={onUpdateParent}
          onRefresh={onRefresh}
          onClickIngredient={onClickIngredient}
          onToggleSelection={onToggleSelection}
          onScopeChange={onScopeChange}
          onConvertToVideo={onConvertToVideo}
        />
        <IngredientTileOverlays
          ingredient={ingredient}
          isReviewEnabled={isReviewEnabled}
          onReviewUpdated={reviewHandler ?? NOOP}
        />
      </div>
    );
  };

  const timeGroups = isTimeGroupingEnabled
    ? groupIngredientsByTime(items)
    : null;

  const shouldVirtualize = items.length > VIRTUALIZE_THRESHOLD;

  const renderMasonry = (columnItems: IIngredient[]) => (
    <Masonry
      getItemAspectRatio={getIngredientAspectRatio}
      getItemKey={getIngredientKey}
      items={columnItems}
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
