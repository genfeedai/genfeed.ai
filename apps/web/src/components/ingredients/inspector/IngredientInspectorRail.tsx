'use client';

import { usePostModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import {
  ButtonSize,
  ButtonVariant,
  formatEnumLabel,
  IngredientCategory,
  IngredientLineageDirection,
  IngredientOrigin,
  IngredientStatus,
  LIBRARY_SHELF_LABELS,
  LibraryShelf,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  type LibraryTypeKey,
} from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useAuthorizedMediaPreview } from '@genfeedai/hooks/media/use-authorized-media-preview';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { useIngredientActions } from '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions';
import { canOptimizeImageSource } from '@genfeedai/utils/media/image-optimization.util';
import {
  formatIngredientFileSize,
  getIngredientDimensionsLabel,
  getIngredientDurationLabel,
  getIngredientFailureReason,
  getIngredientFormatLabel,
  getIngredientModelLabel,
  getIngredientPromptText,
  getIngredientProviderLabel,
  getIngredientStyleLabel,
} from '@genfeedai/utils/media/ingredient-ledger.util';
import {
  getIngredientPreviewUrl,
  isPlaceholderPreviewUrl,
  isRasterPreviewUrl,
} from '@genfeedai/utils/media/ingredient-preview.util';
import {
  isModel3dIngredient,
  isVideoIngredient,
} from '@genfeedai/utils/media/ingredient-type.util';
import { getLibraryAssetType } from '@genfeedai/utils/media/library-asset-type.util';
import { buildContextualRemixHref } from '@genfeedai/utils/url/contextual-remix-url.util';
import { buildAgentPromptHref } from '@genfeedai/utils/url/desktop-loop-url.util';
import ModelViewer from '@ui/display/model-viewer/ModelViewer';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import MediaPlayer from '@ui/media-player/MediaPlayer';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import IngredientQuickActions from '@ui/quick-actions/actions/IngredientQuickActions';
import { Text } from '@ui/typography/text';
import { format } from 'date-fns';
import {
  Box,
  Captions,
  File,
  Film,
  ImageIcon,
  type LucideIcon,
  Maximize2,
  Mic,
  Music,
  UserRound,
  Video,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import IngredientOriginBadge from '@/components/ingredients/ingredient-origin-badge';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';
import { dispatchLibraryAssetsRefresh } from '@/features/ingredients/hooks/library-assets-refresh';
import IngredientReviewPanel from '@/features/library/review/ingredient-review-panel';
import { readRelationshipId } from '@/features/library-remix/library-remix-reference';
import type { IngredientInspectorRailProps } from '@/props/content/ingredient.props';
import IngredientAccessControl from './IngredientAccessControl';
import IngredientLineageStrip from './IngredientLineageStrip';
import IngredientMetadataFields from './IngredientMetadataFields';
import IngredientPromptBlock from './IngredientPromptBlock';
import IngredientStackStrip from './IngredientStackStrip';
import IngredientTagsControl from './IngredientTagsControl';
import IngredientUsedInPosts from './IngredientUsedInPosts';
import IngredientVersionHistory from './IngredientVersionHistory';
import {
  getIngredientShelf,
  LIBRARY_SHELF_BADGE_VARIANTS,
} from './ingredient-shelf.util';
import { requestLibraryAssetRename } from './library-asset-metadata-event';

const AdMultiplierDialog = dynamic(
  () => import('@/features/ad-multiplier/AdMultiplierDialog'),
);
const VideoCaptionsDialog = dynamic(
  () =>
    import(
      '@/features/ingredients/components/tabs/captions/VideoCaptionsDialog'
    ),
);

const TYPE_ICONS: Record<LibraryTypeKey, LucideIcon> = {
  audio: Music,
  avatar: UserRound,
  gif: Film,
  image: ImageIcon,
  model3d: Box,
  text: Captions,
  video: Video,
  voice: Mic,
};

function InspectorField({
  icon: Icon,
  label,
  value,
}: {
  icon?: LucideIcon;
  label: string;
  value?: string | null;
}) {
  if (!value) {
    return null;
  }

  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <Text as="dt" variant="eyebrow" className="shrink-0">
        {label}
      </Text>
      <dd className="min-w-0 truncate text-right text-xs text-foreground/80">
        {Icon ? (
          <Icon
            aria-hidden="true"
            className="mr-1.5 inline-block size-3.5 align-text-bottom text-muted-foreground"
          />
        ) : null}
        {value}
      </dd>
    </div>
  );
}

/**
 * The prompt and a failure reason are long enough to wrap, so each gets its
 * own block instead of a `<dl>` row. Its label travels as a prop like every
 * other label in this rail.
 */
function InspectorNote({
  label,
  text,
  tone = 'default',
}: {
  label: string;
  text?: string | null;
  tone?: 'default' | 'error';
}) {
  if (!text) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Text as="div" variant="eyebrow">
        {label}
      </Text>
      <p
        className={cn(
          'min-w-0 select-text whitespace-pre-wrap break-words text-xs leading-relaxed',
          tone === 'error' ? 'text-destructive' : 'text-foreground/70',
        )}
      >
        {text}
      </p>
    </div>
  );
}

/**
 * The inspector rail — what one asset is, read across all three Library axes at
 * once: its shelf (generation state), its folder (where a person filed it), and
 * its type. It appears only for a single selection; a multi-selection is a bulk
 * action, not something to inspect.
 */
export default function IngredientInspectorRail({
  className,
  detailHref,
  ingredient,
  onDeleted,
  onOpenPreview,
}: IngredientInspectorRailProps) {
  const translate = useTranslations('pages.library.inspector');
  const shelf = getIngredientShelf(ingredient);
  const assetType = getLibraryAssetType(ingredient.category);
  const grant = useAuthorizedMediaPreview(ingredient);
  const { push } = useRouter();
  const { href } = useOrgUrl();
  const isPlaygroundAvailable = useIsAppAvailable('playground');
  const isAgentAvailable = useIsAppAvailable('agent');
  // The rail is a full detail surface, so Publish, Download, Share and Delete
  // run the same handlers the asset cards do. Without them the quick actions
  // render as locked placeholders or drop out of the menu.
  const { openPostBatchModal } = usePostModal();
  const handleLeftListing = useCallback(
    (moved: IIngredient) => {
      // The rail lives in the shell, outside the Library list's tree: the list
      // refetches on this event, and the panel closes on an asset that moved
      // into or out of Trash.
      dispatchLibraryAssetsRefresh({ isListRefresh: true });
      onDeleted?.(moved);
    },
    [onDeleted],
  );
  const { handlers, loadingStates } = useIngredientActions({
    onDeleted: handleLeftListing,
    onRestored: handleLeftListing,
    onPublishIngredient: openPostBatchModal,
  });
  const handleSeeDetails = useCallback(() => {
    if (detailHref) {
      push(detailHref);
    }
  }, [detailHref, push]);
  const handleRename = useCallback((asset: IIngredient) => {
    requestLibraryAssetRename(asset.id);
  }, []);
  const handleCreateVariation = useCallback(
    (image: IIngredient) => {
      if (image.status === IngredientStatus.PROCESSING) {
        return;
      }

      push(
        href(
          buildContextualRemixHref(APP_ROUTES.STUDIO.PLAYGROUND, {
            kind: 'ingredient',
            recordId: image.id,
            recordVersion: image.version?.toString(),
          }),
        ),
      );
    },
    [href, push],
  );
  const brandId = readRelationshipId(ingredient.brand) ?? ingredient.brandId;
  const [multipliedId, setMultipliedId] = useState<string | null>(null);
  const handleMultiply = useCallback((video: IIngredient) => {
    setMultipliedId(video.id);
  }, []);
  const [captionedId, setCaptionedId] = useState<string | null>(null);
  const handleAddCaptions = useCallback((video: IIngredient) => {
    setCaptionedId(video.id);
  }, []);
  const handleUsePrompt = useCallback(
    (source: IIngredient) => {
      if (source.promptText) {
        // One-off generation is Agent-first, so reusing a prompt opens a new
        // Agent thread.
        push(href(buildAgentPromptHref(source.promptText)));
      }
    },
    [href, push],
  );
  const isAudio = [
    IngredientCategory.MUSIC,
    IngredientCategory.VOICE,
    IngredientCategory.AUDIO,
  ].includes(ingredient.category);
  const audioUrl = isAudio
    ? grant
      ? grant.url
      : ingredient.ingredientUrl
    : undefined;
  const previewUrl = grant
    ? isRasterPreviewUrl(grant.url)
      ? grant.url
      : ''
    : getIngredientPreviewUrl(ingredient);
  const videoUrl = isVideoIngredient(ingredient)
    ? grant
      ? (grant.url ?? undefined)
      : ingredient.ingredientUrl
    : undefined;
  // A video's poster is the signed thumbnail of its grant, never the raw
  // ingredient URL, and never the generic placeholder the model stands in.
  const videoPoster = grant
    ? (grant.thumbnailUrl ?? undefined)
    : ingredient.thumbnailUrl;
  const realVideoPoster =
    isRasterPreviewUrl(videoPoster) && !isPlaceholderPreviewUrl(videoPoster)
      ? videoPoster
      : undefined;
  const modelUrl = isModel3dIngredient(ingredient)
    ? grant
      ? (grant.url ?? undefined)
      : ingredient.ingredientUrl
    : undefined;
  const fileSize = formatIngredientFileSize(
    ingredient.fileSize || ingredient.metadataSize,
  );

  return (
    <aside
      aria-label="Asset details"
      className={cn(
        'scroll-fade-y flex min-w-0 flex-col gap-4 overflow-y-auto px-4 pt-4 scrollbar-thin',
        className,
      )}
    >
      {isAudio && shelf !== LibraryShelf.FAILED ? (
        <MediaPlayer
          src={audioUrl}
          className="w-full"
          variant="inspector"
          label={ingredient.metadataLabel || translate('untitled')}
          stopOnUnmount
        />
      ) : null}
      {!isAudio && (previewUrl || videoUrl || modelUrl) ? (
        <div
          data-library-media-id={ingredient.id}
          className="relative h-[clamp(12rem,35dvh,24rem)] w-full shrink-0 overflow-hidden rounded-lg bg-foreground/5"
        >
          {modelUrl ? (
            <ModelViewer
              key={ingredient.id}
              alt={ingredient.metadataLabel || translate('untitled')}
              errorLabel={translate('modelUnavailable')}
              poster={previewUrl || undefined}
              src={modelUrl}
            />
          ) : videoUrl ? (
            <VideoPlayer
              key={ingredient.id}
              // With no poster, ask for the first frame so a metadata-only
              // preload paints a picture instead of a black box.
              src={
                realVideoPoster || videoUrl.includes('#')
                  ? videoUrl
                  : `${videoUrl}#t=0.001`
              }
              thumbnail={realVideoPoster}
            />
          ) : previewUrl ? (
            <Image
              alt={ingredient.metadataLabel || translate('untitled')}
              className="object-contain outline-media"
              fill
              sizes="(min-width: 1024px) 480px, 90vw"
              src={previewUrl}
              unoptimized={
                ingredient.category === IngredientCategory.GIF ||
                !canOptimizeImageSource(previewUrl)
              }
            />
          ) : null}
        </div>
      ) : null}

      {/* A failed generation has nothing to preview. */}
      <div className="flex flex-wrap items-center gap-1">
        {onOpenPreview &&
        !isAudio &&
        !modelUrl &&
        shelf !== LibraryShelf.FAILED ? (
          <Button
            ariaLabel={translate('openPreview')}
            data-testid="library-open-preview"
            icon={<Maximize2 className="size-4" />}
            onClick={onOpenPreview}
            size={ButtonSize.ICON}
            tooltip={translate('openPreview')}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        ) : null}
        <IngredientQuickActions
          align="start"
          isDeleting={loadingStates.isDeleting}
          isDownloading={loadingStates.isDownloading}
          isHeaderEmbedded
          isPublishing={loadingStates.isPublishing}
          isRestoring={loadingStates.isRestoring}
          onDelete={handlers.handleDelete}
          onRestore={handlers.handleRestore}
          onDownload={handlers.handleDownload}
          onCreateVariation={
            isPlaygroundAvailable &&
            ingredient.category === IngredientCategory.IMAGE
              ? handleCreateVariation
              : undefined
          }
          // The admin page of an asset has its own captions tab.
          onAddCaptions={detailHref ? undefined : handleAddCaptions}
          onMultiply={
            isPlaygroundAvailable && brandId ? handleMultiply : undefined
          }
          onPublish={handlers.handlePublish}
          onRename={handleRename}
          onSeeDetails={detailHref ? handleSeeDetails : undefined}
          onShare={handlers.handleShare}
          onUsePrompt={
            isAgentAvailable && ingredient.promptText
              ? handleUsePrompt
              : undefined
          }
          selectedIngredient={ingredient}
        />
      </div>

      <div className="flex flex-col gap-2">
        <IngredientMetadataFields key={ingredient.id} ingredient={ingredient} />
        {shelf ? (
          <Badge
            className="w-fit"
            variant={LIBRARY_SHELF_BADGE_VARIANTS[shelf]}
          >
            {LIBRARY_SHELF_LABELS[shelf]}
          </Badge>
        ) : null}
      </div>

      {isAgentAvailable && shelf !== LibraryShelf.FAILED ? (
        <IngredientReviewPanel
          ingredient={ingredient}
          key={`review:${ingredient.id}`}
        />
      ) : null}

      <dl className="flex flex-col divide-y divide-foreground/5">
        <InspectorField
          icon={assetType ? TYPE_ICONS[assetType.id] : File}
          label={translate('type')}
          value={
            assetType?.label ??
            formatEnumLabel(ingredient.category) ??
            ingredient.category
          }
        />
        {ingredient.origin &&
        ingredient.origin !== IngredientOrigin.GENERATED ? (
          <div className="flex items-baseline justify-between gap-3 py-1.5">
            <Text as="dt" variant="eyebrow" className="shrink-0">
              {translate('origin')}
            </Text>
            <dd className="min-w-0">
              <IngredientOriginBadge origin={ingredient.origin} />
            </dd>
          </div>
        ) : null}
        <InspectorField
          label={translate('model')}
          value={getIngredientModelLabel(ingredient)}
        />
        <InspectorField
          label={translate('provider')}
          value={getIngredientProviderLabel(ingredient)}
        />
        <InspectorField
          label={translate('style')}
          value={getIngredientStyleLabel(ingredient)}
        />
        <InspectorField
          label={translate('dimensions')}
          value={getIngredientDimensionsLabel(ingredient)}
        />
        <InspectorField
          label={translate('duration')}
          value={getIngredientDurationLabel(ingredient)}
        />
        <InspectorField
          label={translate('format')}
          value={getIngredientFormatLabel(ingredient)}
        />
        <InspectorField label={translate('file')} value={fileSize} />
        <InspectorField
          label={translate('created')}
          value={
            ingredient.createdAt
              ? format(new Date(ingredient.createdAt), 'd MMM yyyy, HH:mm')
              : null
          }
        />
        {brandId ? (
          <IngredientAccessControl
            ingredient={ingredient}
            key={`access:${ingredient.id}`}
          />
        ) : null}
      </dl>

      <InspectorNote
        label={translate('failureReason')}
        text={getIngredientFailureReason(ingredient)}
        tone="error"
      />
      <IngredientPromptBlock
        key={ingredient.id}
        prompt={getIngredientPromptText(ingredient)}
      />

      <IngredientTagsControl ingredient={ingredient} />

      <IngredientUsedInPosts ingredientId={ingredient.id} />

      <IngredientStackStrip ingredientId={ingredient.id} />
      <IngredientVersionHistory ingredientId={ingredient.id} />
      <IngredientLineageStrip
        direction={IngredientLineageDirection.MADE_FROM}
        ingredientId={ingredient.id}
      />
      <IngredientLineageStrip
        direction={IngredientLineageDirection.USED_IN}
        ingredientId={ingredient.id}
      />
      {captionedId === ingredient.id ? (
        <VideoCaptionsDialog
          onClose={() => setCaptionedId(null)}
          video={ingredient}
        />
      ) : null}
      {brandId && multipliedId === ingredient.id ? (
        <AdMultiplierDialog
          brandId={brandId}
          onClose={() => setMultipliedId(null)}
          onCreatePost={(version) => {
            setMultipliedId(null);
            openPostBatchModal(version);
          }}
          video={ingredient}
        />
      ) : null}
    </aside>
  );
}
