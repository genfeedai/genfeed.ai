'use client';
import { useAssetSelection } from '@genfeedai/contexts/ui/asset-selection.context';
import { useContextSidebar } from '@genfeedai/contexts/ui/context-sidebar-context';
import {
  ButtonVariant,
  categoryToString,
  formatEnumLabel,
  IngredientCategory,
  type IngredientFormat,
  IngredientStatus,
  PageScope,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createAdminIngredientRoute,
  EMPTY_STATES,
} from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { useAuthorizedMediaPreview } from '@genfeedai/hooks/media/use-authorized-media-preview';
import { useIntersectionObserver } from '@genfeedai/hooks/ui/use-intersection-observer/use-intersection-observer';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import {
  getIngredientFailureReason,
  getIngredientModelLabel,
  getIngredientProviderLabel,
  getIngredientSizeLabel,
  isFailedIngredient,
} from '@genfeedai/utils/media/ingredient-ledger.util';
import {
  getIngredientPreviewUrl,
  isRasterPreviewUrl,
} from '@genfeedai/utils/media/ingredient-preview.util';
import {
  getIngredientDisplayLabel,
  isVideoIngredient,
} from '@genfeedai/utils/media/ingredient-type.util';
import { getLibraryAssetType } from '@genfeedai/utils/media/library-asset-type.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useUrlSelection } from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import { useStoryboardEntry } from '@hooks/ui/use-storyboard-entry/use-storyboard-entry';
import { SkeletonList } from '@ui/display/skeleton/skeleton';
import AppTable from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import LazyLoadingFallback from '@ui/loading/fallback/LazyLoadingFallback';
import MediaPlayer from '@ui/media-player/MediaPlayer';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import {
  Eye,
  Film,
  ImageIcon,
  Music,
  RefreshCw,
  TextCursorInput,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import IngredientOriginBadge from '@/components/ingredients/ingredient-origin-badge';
import IngredientTagChips from '@/components/ingredients/ingredient-tag-chips';
import { requestLibraryAssetRename } from '@/components/ingredients/inspector/library-asset-metadata-event';
import LibraryAssetTypeBadge from '@/components/ingredients/library-asset-type-badge';
import IngredientsMediaGrid from '@/components/ingredients/list/media-grid/IngredientsMediaGrid';
import { resolveIngredientAspectRatio } from '@/components/ingredients/list/media-grid/ingredient-aspect-ratio.util';
import {
  getIngredientTileKind,
  isIngredientPlayable,
} from '@/components/ingredients/list/media-grid/ingredient-tile-kind.util';
import IngredientTimeGroupHeading from '@/components/ingredients/list/media-grid/ingredient-time-group-heading';
import { groupIngredientsByTime } from '@/components/ingredients/list/media-grid/ingredient-time-groups.util';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';
import FailedIngredientsRecovery from '@/features/ingredients/components/ingredients/list/recovery/FailedIngredientsRecovery';
import IngredientSound from '@/features/ingredients/components/ingredients/sound/IngredientSound';
import IngredientStatusCell from '@/features/ingredients/components/list/content/IngredientStatusCell';
import IngredientVideoHoverPreview from '@/features/ingredients/components/list/content/IngredientVideoHoverPreview';
import type { IngredientsListContentProps } from '@/features/ingredients/props/ingredients-list.props';
import type { IngredientTimeGroupHeadingProps } from '@/props/content/ingredient.props';

const IMAGE_URL_EXTENSION_PATTERN = /\.(avif|gif|jpe?g|png|webp)(?:$|[?#])/i;

// React Flow is heavier than the whole grid; only the canvas view pays for it.
const LibraryCanvas = dynamic(
  () =>
    import(
      '@/features/ingredients/components/ingredients/canvas/LibraryCanvas'
    ),
  {
    loading: () => <LazyLoadingFallback variant="minimal" />,
    ssr: false,
  },
);

function IngredientTableVideoPreview({
  url,
  label,
}: {
  url: string;
  label: string;
}) {
  const { ref, isIntersecting } = useIntersectionObserver<HTMLDivElement>({
    rootMargin: '100px',
    triggerOnce: true,
  });
  const [isReady, setIsReady] = useState(false);
  const [hasError, setHasError] = useState(false);

  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      className="relative flex size-10 items-center justify-center overflow-hidden rounded-md bg-foreground/5 text-muted-foreground"
    >
      {!isReady || hasError ? (
        <Film className="size-4" data-testid="ingredient-preview-fallback" />
      ) : null}
      {isIntersecting && !hasError ? (
        <div
          data-testid="ingredient-video-preview"
          className={`pointer-events-none absolute inset-0 size-10 ${isReady ? 'opacity-100' : 'opacity-0'}`}
        >
          <VideoPlayer
            src={url}
            mediaClassName="object-cover"
            config={{
              autoPlay: false,
              controls: false,
              muted: true,
              loop: false,
              playsInline: true,
              preload: 'metadata',
            }}
            mediaProps={{
              'aria-hidden': true,
              tabIndex: -1,
              onLoadedMetadata: (event) => {
                const video = event.currentTarget;
                if (Number.isFinite(video.duration) && video.duration > 0) {
                  video.currentTime = Math.min(0.05, video.duration / 2);
                }
              },
              onLoadedData: () => setIsReady(true),
              onSeeked: () => setIsReady(true),
              onError: () => setHasError(true),
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

function IngredientTablePreview({ ingredient }: { ingredient: IIngredient }) {
  const grant = useAuthorizedMediaPreview(ingredient);
  const label = getIngredientDisplayLabel(ingredient) || 'Asset preview';
  const isVideo = isVideoIngredient(ingredient);
  const assetType = getLibraryAssetType(ingredient.category);
  const isAudio = getIngredientTileKind(ingredient) === 'audio';
  const videoAsset = isVideo || assetType?.id === 'video';
  // Video grants can point at extensionless delivery endpoints. Only a known
  // image suffix identifies an authorized poster; retained raw URLs never
  // replace a pending or failed capability.
  const grantIsPoster = Boolean(
    grant?.url && IMAGE_URL_EXTENSION_PATTERN.test(grant.url),
  );
  const placeholderPrefix = `${EnvironmentService.assetsEndpoint}/placeholders/`;
  const thumbnailUrl = ingredient.thumbnailUrl;
  const legacyVideoUrl = ingredient.ingredientUrl;
  const legacyPosterUrl = videoAsset
    ? isRasterPreviewUrl(thumbnailUrl) &&
      !thumbnailUrl.startsWith(placeholderPrefix)
      ? thumbnailUrl
      : legacyVideoUrl &&
          IMAGE_URL_EXTENSION_PATTERN.test(legacyVideoUrl) &&
          !legacyVideoUrl.startsWith(placeholderPrefix)
        ? legacyVideoUrl
        : undefined
    : getIngredientPreviewUrl(ingredient);
  const previewUrl = grant
    ? grant.state === 'READY' &&
      (!videoAsset || grantIsPoster) &&
      isRasterPreviewUrl(grant.url)
      ? grant.url
      : ''
    : legacyPosterUrl;
  // The playable file, whatever the thumbnail shows: hovering a video row's
  // thumbnail plays it, even when a poster frame is what the cell displays.
  const playableVideoUrl =
    videoAsset &&
    !isFailedIngredient(ingredient) &&
    ingredient.status !== IngredientStatus.PROCESSING
      ? grant
        ? grant.state === 'READY' &&
          grant.url &&
          !IMAGE_URL_EXTENSION_PATTERN.test(grant.url)
          ? grant.url
          : null
        : legacyVideoUrl &&
            !legacyVideoUrl.startsWith(placeholderPrefix) &&
            !IMAGE_URL_EXTENSION_PATTERN.test(legacyVideoUrl)
          ? legacyVideoUrl
          : null
      : null;
  const videoUrl = previewUrl ? null : playableVideoUrl;

  const thumbnail = videoUrl ? (
    <IngredientTableVideoPreview key={videoUrl} url={videoUrl} label={label} />
  ) : !previewUrl ? (
    <div
      aria-label={label}
      className="flex size-10 items-center justify-center rounded-md bg-foreground/5 text-muted-foreground"
      data-testid="ingredient-preview-fallback"
      role="img"
    >
      {videoAsset ? (
        <Film className="size-4" />
      ) : isAudio ? (
        <Music className="size-4" />
      ) : (
        <ImageIcon className="size-4" />
      )}
    </div>
  ) : (
    <div className="relative size-10 overflow-hidden rounded-md bg-foreground/5">
      <Image
        alt={label}
        className="size-10 object-cover outline-media"
        height={40}
        sizes="40px"
        src={previewUrl}
        width={40}
      />
      {videoAsset ? (
        <span
          className={
            'pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20' /* design-system-allow-content-color -- media overlay */
          }
        >
          <Film
            className={
              'size-3.5 text-white' /* design-system-allow-content-color -- media overlay */
            }
          />
        </span>
      ) : null}
    </div>
  );

  return playableVideoUrl ? (
    <IngredientVideoHoverPreview
      aspectRatio={resolveIngredientAspectRatio(ingredient)}
      label={label}
      videoUrl={playableVideoUrl}
    >
      {thumbnail}
    </IngredientVideoHoverPreview>
  ) : (
    thumbnail
  );
}

/**
 * The list view is a ledger, so a row says what the asset is and — when the
 * generation failed — why. A red status chip with no reason forces the operator
 * back into the modal to find out what the provider actually said.
 */
function IngredientLedgerAssetCell({
  detailHref,
  ingredient,
}: {
  /** The asset's own page; the name links there while the row opens the sidebar. */
  detailHref?: string;
  ingredient: IIngredient;
}) {
  const grant = useAuthorizedMediaPreview(ingredient);
  const label = getIngredientDisplayLabel(ingredient);
  const failureReason = getIngredientFailureReason(ingredient);
  const promptText = ingredient.promptText?.trim();
  const isAudio = getIngredientTileKind(ingredient) === 'audio';

  return (
    <div className="flex w-40 min-w-0 max-w-40 items-center gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {detailHref ? (
          <Link
            className="truncate text-sm font-medium hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            href={detailHref}
            prefetch={false}
            title={label || undefined}
          >
            {label || 'Untitled asset'}
          </Link>
        ) : (
          <SimpleTooltip label={label || undefined}>
            <span className="truncate text-sm font-medium">
              {label || 'Untitled asset'}
            </span>
          </SimpleTooltip>
        )}
        {failureReason ? (
          <SimpleTooltip label={failureReason}>
            <span
              className="truncate text-xs text-destructive"
              data-testid={`ingredient-failure-reason-${ingredient.id}`}
            >
              {failureReason}
            </span>
          </SimpleTooltip>
        ) : promptText ? (
          <SimpleTooltip label={promptText}>
            <span className="truncate text-xs text-muted-foreground">
              {promptText}
            </span>
          </SimpleTooltip>
        ) : null}
      </div>
      {isAudio ? (
        <MediaPlayer
          src={
            isIngredientPlayable(ingredient)
              ? grant
                ? (grant.url ?? undefined)
                : ingredient.ingredientUrl
              : undefined
          }
          label={label || 'Untitled asset'}
          stopOnUnmount
        />
      ) : null}
    </div>
  );
}

export default function IngredientsListContent({
  recovery,
  type,
  activeTypeLabel,
  scope,
  singularType,
  viewMode,
  formatFilter,
  isLoading,
  filteredIngredients,
  hasFilteredEmptyState,
  selectedIngredientIds,
  isActionsEnabled,
  isDragEnabled,
  isPortraiting,
  isGeneratingCaptions,
  isMirroring,
  isReversing,
  onSelectionChange,
  onDeleteIngredient,
  onArchiveIngredient,
  onConvertToPortrait,
  onConvertToVideo,
  onGenerateCaptions,
  onReverse,
  onMirror,
  onUpdateParent,
  onRefresh,
  onPublishIngredient,
  onOpenLightbox,
  onClearFilters,
  onSetIngredients,
  onScopeChange,
  onCopyPrompt,
  onReprompt,
}: IngredientsListContentProps) {
  const translate = useTranslations('pages.library');
  const translateActions = useTranslations('ui.quickActions');
  const storyboardEntry = useStoryboardEntry();
  const { href } = useOrgUrl();
  // Only point at Playground when the organization has it.
  const isPlaygroundAvailable = useIsAppAvailable('playground');
  const translateRetry = useTranslations('common.libraryRetry');
  // This full-card layout is reserved for a route whose *type* is dedicated
  // to audio (the legacy per-category admin pages) — every Library route's
  // singular type is the unified `IngredientCategory.INGREDIENT` token, so
  // this stays false there regardless of what the filtered assets are. That
  // is deliberate: a Library view (list or the grid's "other assets" table)
  // keeps its selection checkboxes, status, and retry action for audio rows
  // too, via the per-row audio control in `columns` below — it does not fall
  // back to this selection-less card layout just because every visible row
  // happens to be audio.
  const isAudioCategory =
    singularType === IngredientCategory.MUSIC ||
    singularType === IngredientCategory.VOICE;

  const isMediaCategory =
    singularType === IngredientCategory.IMAGE ||
    singularType === IngredientCategory.VIDEO ||
    singularType === IngredientCategory.GIF;

  const { nonVisualIngredients, gridIngredients } = useMemo(() => {
    const visual: IIngredient[] = [];
    const nonVisual: IIngredient[] = [];

    for (const ingredient of filteredIngredients) {
      const assetType = getLibraryAssetType(ingredient.category)?.id;

      // Posters and the audio and text tiles all live in the masonry; only
      // an asset with no tile of its own falls back to the table below it.
      if (
        assetType === 'image' ||
        assetType === 'video' ||
        assetType === 'gif' ||
        assetType === 'avatar' ||
        getIngredientTileKind(ingredient)
      ) {
        visual.push(ingredient);
      } else {
        nonVisual.push(ingredient);
      }
    }

    return { nonVisualIngredients: nonVisual, gridIngredients: visual };
  }, [filteredIngredients]);

  const {
    lightboxRequestCount,
    requestedLightboxIngredient,
    selectedIngredient: publishedIngredient,
    setSelectedAsset,
  } = useAssetSelection();
  const handleReviewUpdated = useCallback(
    (updated: IIngredient) => {
      onSetIngredients((current) =>
        current.flatMap((ingredient) => {
          if (ingredient.id !== updated.id) return [ingredient];
          return updated.status === IngredientStatus.REJECTED
            ? []
            : [
                {
                  ...ingredient,
                  status: updated.status,
                  reviewStatus: updated.reviewStatus ?? ingredient.reviewStatus,
                },
              ];
        }),
      );
      if (publishedIngredient?.id === updated.id) {
        setSelectedAsset({
          ...publishedIngredient,
          status: updated.status,
          reviewStatus:
            updated.reviewStatus ?? publishedIngredient.reviewStatus,
        });
      }
    },
    [onSetIngredients, publishedIngredient, setSelectedAsset],
  );

  // Every scope inspects an asset in the context sidebar. Only the admin lists
  // also link the name to the asset's admin page; only a workspace scope can
  // start a storyboard from an asset.
  const isAdminScope = scope === PageScope.SUPERADMIN;
  const isWorkspaceScope = !isAdminScope;

  const columns = useMemo(
    () => [
      {
        className: 'w-12',
        header: '',
        key: 'ingredientUrl',
        render: (ingredient: IIngredient) => (
          <IngredientTablePreview ingredient={ingredient} />
        ),
      },
      {
        className: 'w-44',
        header: translate('browser.columns.asset'),
        key: 'metadataLabel',
        render: (ingredient: IIngredient) => (
          <IngredientLedgerAssetCell
            detailHref={
              isAdminScope
                ? createAdminIngredientRoute(ingredient.category, ingredient.id)
                : undefined
            }
            ingredient={ingredient}
          />
        ),
      },
      {
        className: 'w-20',
        header: translate('browser.columns.type'),
        key: 'category',
        render: (ingredient: IIngredient) => {
          const format =
            ingredient.ingredientFormat || ingredient.format || undefined;
          const formatLabel = formatEnumLabel(format);

          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <LibraryAssetTypeBadge category={ingredient.category} />
              {formatLabel ? (
                <Badge variant="secondary">{formatLabel}</Badge>
              ) : null}
            </div>
          );
        },
      },
      {
        className: 'w-20',
        header: translate('browser.columns.origin'),
        key: 'origin',
        render: (ingredient: IIngredient) => (
          <IngredientOriginBadge origin={ingredient.origin} />
        ),
      },
      {
        className: 'w-16',
        header: translate('browser.columns.tags'),
        key: 'tags',
        render: (ingredient: IIngredient) =>
          ingredient.tags && ingredient.tags.length > 0 ? (
            <IngredientTagChips max={1} tags={ingredient.tags} />
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        className: 'w-24',
        header: translate('browser.columns.model'),
        key: 'model',
        render: (ingredient: IIngredient) => {
          const modelLabel = getIngredientModelLabel(ingredient);

          if (!modelLabel) {
            return <span className="text-muted-foreground">—</span>;
          }

          const providerLabel = getIngredientProviderLabel(ingredient);

          return (
            <div className="flex w-20 min-w-0 max-w-20 flex-col">
              <SimpleTooltip label={modelLabel}>
                <span className="truncate text-sm">{modelLabel}</span>
              </SimpleTooltip>
              {providerLabel ? (
                <span className="truncate text-xs text-muted-foreground">
                  {providerLabel}
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        className: 'w-20',
        header: translate('browser.columns.size'),
        key: 'metadataSize',
        render: (ingredient: IIngredient) => {
          const sizeLabel = getIngredientSizeLabel(ingredient);

          if (!sizeLabel) {
            return <span className="text-muted-foreground">—</span>;
          }

          return (
            <SimpleTooltip label={sizeLabel}>
              <span className="block truncate text-xs tabular-nums text-foreground/70">
                {sizeLabel}
              </span>
            </SimpleTooltip>
          );
        },
      },
      {
        className: 'w-20',
        header: translate('browser.columns.created'),
        key: 'createdAt',
        render: (ingredient: IIngredient) => (
          <TableDateCell hasTime={false} value={ingredient.createdAt} />
        ),
      },
      {
        className: 'w-32',
        header: translate('browser.columns.status'),
        key: 'status',
        render: (ingredient: IIngredient) => (
          <IngredientStatusCell
            ingredient={ingredient}
            isActionsEnabled={isActionsEnabled}
            onUpdated={handleReviewUpdated}
          />
        ),
      },
    ],
    [translate, isActionsEnabled, handleReviewUpdated, isAdminScope],
  );

  const revealInspector = useContextSidebar()?.reveal;
  const inspectIngredient = useCallback(
    (ingredient: IIngredient) => {
      setSelectedAsset(ingredient);
      revealInspector?.();
    },
    [revealInspector, setSelectedAsset],
  );
  // The inspected asset lives in the URL as `?selected=<id>`, so a refresh or a
  // shared link reopens the inspector once the grid has loaded the asset.
  const loadedIngredientIds = useMemo(
    () => filteredIngredients.map((ingredient) => ingredient.id),
    [filteredIngredients],
  );
  const restoreInspectedIngredient = useCallback(
    (id: string) => {
      const restored = filteredIngredients.find(
        (ingredient) => ingredient.id === id,
      );
      if (restored) {
        setSelectedAsset(restored);
      }
    },
    [filteredIngredients, setSelectedAsset],
  );
  useUrlSelection({
    ids: loadedIngredientIds,
    onRestore: restoreInspectedIngredient,
    selectedId: publishedIngredient?.id ?? null,
  });
  // The name is edited in the inspector, so Rename opens it on the asset with
  // its title field ready to type in.
  const renameIngredient = useCallback(
    (ingredient: IIngredient) => {
      inspectIngredient(ingredient);
      requestLibraryAssetRename(ingredient.id);
    },
    [inspectIngredient],
  );

  // The lightbox is the full-size view; when it cannot open (an asset with no
  // media to show) the sidebar still has the record.
  const openIngredientPreview = useCallback(
    (ingredient: IIngredient) => {
      if (!onOpenLightbox(ingredient)) {
        inspectIngredient(ingredient);
      }
    },
    [inspectIngredient, onOpenLightbox],
  );

  const handleToggleSelection = useCallback(
    (ingredient: IIngredient) => {
      onSelectionChange(
        selectedIngredientIds.includes(ingredient.id)
          ? selectedIngredientIds.filter((id) => id !== ingredient.id)
          : [...selectedIngredientIds, ingredient.id],
      );
    },
    [onSelectionChange, selectedIngredientIds],
  );

  const tableActions = useMemo(
    () => [
      {
        icon: <Eye />,
        onClick: inspectIngredient,
        tooltip: 'View',
      },
      {
        icon: <Film />,
        onClick: storyboardEntry.createFromAsset,
        tooltip: (ingredient: IIngredient) =>
          isVideoIngredient(ingredient)
            ? translateActions('remixThisVideo')
            : 'Add to Storyboard',
        isVisible: (ingredient: IIngredient) =>
          isWorkspaceScope &&
          isActionsEnabled &&
          storyboardEntry.canCreateFromAsset(ingredient),
        isDisabled: (ingredient: IIngredient) =>
          storyboardEntry.pendingAssetId === ingredient.id,
      },
      {
        icon: <TextCursorInput />,
        isVisible: () => isWorkspaceScope && isActionsEnabled,
        onClick: renameIngredient,
        tooltip: translateActions('rename'),
      },
      {
        icon: <RefreshCw />,
        isVisible: (ingredient: IIngredient) =>
          Boolean(onReprompt) && isFailedIngredient(ingredient),
        onClick: (ingredient: IIngredient) => onReprompt?.(ingredient),
        tooltip: translateRetry('retryAriaLabel'),
      },
    ],
    [
      inspectIngredient,
      isActionsEnabled,
      onReprompt,
      renameIngredient,
      translateRetry,
      isWorkspaceScope,
      storyboardEntry.canCreateFromAsset,
      storyboardEntry.createFromAsset,
      storyboardEntry.pendingAssetId,
      translateActions,
    ],
  );

  const content = useMemo(() => {
    if (viewMode === 'canvas') {
      // The canvas is a free-placement surface, so it needs a bounded box of
      // its own — the Library page scrolls, and `h-full` inside a scrolling
      // column collapses React Flow to zero height.
      return (
        <div className="h-[70vh] min-h-[32rem] overflow-hidden rounded-lg border border-border">
          <LibraryCanvas
            ingredients={filteredIngredients}
            isLoading={isLoading}
          />
        </div>
      );
    }

    if (viewMode === 'list') {
      const timeGroups = groupIngredientsByTime(filteredIngredients);
      const groupHeadingById = new Map<
        string,
        IngredientTimeGroupHeadingProps
      >();

      if (timeGroups) {
        for (const group of timeGroups) {
          const first = group.items[0];
          if (first) {
            groupHeadingById.set(first.id, {
              count: group.items.length,
              label: group.label,
            });
          }
        }
      }

      return (
        <AppTable
          density="compact"
          enableDragScroll
          scrollAriaLabel={translate('scrollTable')}
          items={filteredIngredients}
          isLoading={isLoading}
          columns={columns}
          selectable
          selectedIds={selectedIngredientIds}
          onSelectionChange={onSelectionChange}
          getItemId={(ingredient: IIngredient) => ingredient.id}
          actions={tableActions}
          onRowClick={inspectIngredient}
          isHeaderPinned
          getGroupHeading={
            timeGroups
              ? (ingredient) => {
                  const heading = groupHeadingById.get(ingredient.id);
                  if (!heading) {
                    return null;
                  }

                  return {
                    key: heading.label,
                    content: (
                      <IngredientTimeGroupHeading
                        count={heading.count}
                        label={heading.label}
                        placement="under-column-header"
                      />
                    ),
                  };
                }
              : undefined
          }
        />
      );
    }

    if (isAudioCategory) {
      if (isLoading) {
        return <SkeletonList count={6} />;
      }

      // `IngredientSound` maps over its items and renders nothing at all for an
      // empty list, so an empty music or voice library used to be a blank pane.
      // Mirror the media grid and say so.
      if (filteredIngredients.length === 0) {
        const noun = categoryToString(singularType);
        return <EmptyState title={`No ${noun} yet`} className="w-full" />;
      }

      return (
        <IngredientSound
          ingredients={filteredIngredients}
          setIngredients={onSetIngredients}
        />
      );
    }

    if (isMediaCategory || viewMode === 'grid') {
      const mediaItems = isMediaCategory
        ? filteredIngredients
        : gridIngredients;
      // `type` is 'ingredients' on every Library route — the type axis is a
      // clearable chip, so the noun follows the chips, not the URL.
      const mediaNoun = (
        activeTypeLabel ?? (type === 'ingredients' ? 'assets' : type)
      ).toLowerCase();

      return (
        <div className="flex flex-col gap-6">
          {mediaItems.length > 0 || nonVisualIngredients.length === 0 ? (
            <IngredientsMediaGrid
              emptyLabel={`No ${mediaNoun} yet`}
              emptyActions={
                isPlaygroundAvailable ? (
                  <Button asChild variant={ButtonVariant.DEFAULT}>
                    <Link href={href(APP_ROUTES.STUDIO.PLAYGROUND)}>
                      {translate('emptyOpenPlayground')}
                    </Link>
                  </Button>
                ) : undefined
              }
              items={mediaItems}
              onDeleteIngredient={onDeleteIngredient}
              onMarkArchived={onArchiveIngredient}
              onConvertToPortrait={onConvertToPortrait}
              onGenerateCaptions={onGenerateCaptions}
              onReverse={onReverse}
              onMirror={onMirror}
              onSeeDetails={inspectIngredient}
              onRename={isWorkspaceScope ? renameIngredient : undefined}
              onUpdateParent={onUpdateParent}
              onRefresh={onRefresh}
              onReviewUpdated={handleReviewUpdated}
              selectedIds={selectedIngredientIds}
              isPortraiting={isPortraiting}
              isGeneratingCaptions={isGeneratingCaptions}
              isMirroring={isMirroring}
              isReversing={isReversing}
              isLoading={isLoading}
              isActionsEnabled={isActionsEnabled}
              isDragEnabled={isDragEnabled}
              format={
                formatFilter ? (formatFilter as IngredientFormat) : undefined
              }
              onPublishIngredient={onPublishIngredient}
              onClickIngredient={inspectIngredient}
              onToggleSelection={handleToggleSelection}
              onScopeChange={onScopeChange}
              onConvertToVideo={onConvertToVideo}
              onCopyPrompt={onCopyPrompt}
              onReprompt={onReprompt}
            />
          ) : null}

          {viewMode === 'grid' && nonVisualIngredients.length > 0 ? (
            <section className="flex flex-col gap-2">
              <h3 className="text-2xs font-semibold uppercase tracking-label text-muted-foreground">
                {translate('otherAssets')}
              </h3>
              <AppTable
                density="compact"
                enableDragScroll
                scrollAriaLabel={translate('scrollTable')}
                items={nonVisualIngredients}
                isLoading={false}
                columns={columns}
                selectable
                selectedIds={selectedIngredientIds}
                onSelectionChange={onSelectionChange}
                getItemId={(ingredient: IIngredient) => ingredient.id}
                actions={tableActions}
                onRowClick={inspectIngredient}
              />
            </section>
          ) : null}
        </div>
      );
    }

    return (
      <AppTable
        density="compact"
        enableDragScroll
        scrollAriaLabel={translate('scrollTable')}
        items={filteredIngredients}
        isLoading={isLoading}
        columns={columns}
        selectable
        selectedIds={selectedIngredientIds}
        onSelectionChange={onSelectionChange}
        getItemId={(ingredient: IIngredient) => ingredient.id}
        actions={tableActions}
        onRowClick={inspectIngredient}
      />
    );
  }, [
    activeTypeLabel,
    columns,
    filteredIngredients,
    formatFilter,
    inspectIngredient,
    handleToggleSelection,
    handleReviewUpdated,
    isActionsEnabled,
    isDragEnabled,
    isAudioCategory,
    isGeneratingCaptions,
    isLoading,
    isMediaCategory,
    isMirroring,
    isPlaygroundAvailable,
    isPortraiting,
    isReversing,
    isWorkspaceScope,
    onArchiveIngredient,
    onConvertToPortrait,
    onConvertToVideo,
    onCopyPrompt,
    onGenerateCaptions,
    onMirror,
    onRefresh,
    onReprompt,
    onReverse,
    onScopeChange,
    onSelectionChange,
    onSetIngredients,
    onUpdateParent,
    onDeleteIngredient,
    onPublishIngredient,
    nonVisualIngredients,
    renameIngredient,
    selectedIngredientIds,
    singularType,
    tableActions,
    translate,
    type,
    viewMode,
    gridIngredients,
    href,
  ]);

  // Refresh the inspected record after edits without coupling the rail to
  // checkbox selection. Closing the rail leaves the bulk selection intact.
  // use-effect-audit: ignore mirrors edits into the shared selection store
  useEffect(() => {
    if (!publishedIngredient) {
      return;
    }
    const current = filteredIngredients.find(
      (ingredient) => ingredient.id === publishedIngredient.id,
    );
    if (current && current !== publishedIngredient) {
      setSelectedAsset(current);
    }
  }, [filteredIngredients, publishedIngredient, setSelectedAsset]);

  // The sidebar preview asks for the lightbox by bumping a counter; a request
  // that predates this grid's mount is not ours to honor.
  const handledLightboxRequestRef = useRef(lightboxRequestCount);
  // use-effect-audit: ignore opens the lightbox on the sidebar's request counter
  useEffect(() => {
    if (lightboxRequestCount === handledLightboxRequestRef.current) {
      return;
    }
    handledLightboxRequestRef.current = lightboxRequestCount;
    if (requestedLightboxIngredient) {
      openIngredientPreview(requestedLightboxIngredient);
    }
  }, [
    lightboxRequestCount,
    openIngredientPreview,
    requestedLightboxIngredient,
  ]);

  // Leaving the library drops the selection so the composer stops citing an
  // asset the operator can no longer see.
  // use-effect-audit: ignore releases timers, requests or subscriptions on unmount
  useEffect(() => () => setSelectedAsset(null), [setSelectedAsset]);

  return (
    <div
      className={`flex-1 min-w-0 ${
        isAudioCategory
          ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2'
          : ''
      }`}
    >
      {recovery && !isLoading ? (
        <FailedIngredientsRecovery
          {...recovery}
          ingredients={filteredIngredients.filter(isFailedIngredient)}
          selectedIds={selectedIngredientIds}
          isActionsEnabled={isActionsEnabled}
          onSelectionChange={onSelectionChange}
          onInspect={inspectIngredient}
        />
      ) : hasFilteredEmptyState ? (
        <EmptyState
          title={EMPTY_STATES.RESULTS_FOUND}
          action={{
            label: 'Clear Filters',
            onClick: onClearFilters,
            variant: ButtonVariant.SECONDARY,
          }}
          className="w-full max-w-lg"
        />
      ) : (
        content
      )}
    </div>
  );
}
