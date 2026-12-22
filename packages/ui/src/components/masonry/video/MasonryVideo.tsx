'use client';

import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useIngredientActions } from '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions';
import { useRepostVariant } from '@genfeedai/hooks/ui/ingredient/use-repost-variant/use-repost-variant';
import { useVideoTranslation } from '@genfeedai/hooks/ui/ingredient/use-video-translation/use-video-translation';
import type { MasonryVideoProps } from '@genfeedai/props/content/masonry.props';
import { getIngredientFailureReason } from '@genfeedai/utils/media/ingredient-ledger.util';
import { MasonryTilePin } from '@ui/display/masonry/MasonryPinContext';
import DraggableIngredient from '@ui/drag-drop/draggable/DraggableIngredient';
import DropZoneIngredient from '@ui/drag-drop/zone-ingredient/DropZoneIngredient';
import MasonryBrandLogo from '@ui/masonry/shared/MasonryBrandLogo';
import MasonryConfirmBridge from '@ui/masonry/shared/MasonryConfirmBridge';
import MasonrySelectionToggle from '@ui/masonry/shared/MasonrySelectionToggle';
import VideoPreviewControls from '@ui/masonry/shared/VideoPreviewControls';
import { SCROLL_FOCUS_SURFACE_CLASS } from '@ui/styles/scroll-focus';
import { SELECTED_CARD_CLASS } from '@ui/styles/selected-card';
import { useState } from 'react';
import MasonryVideoActionsBar from './MasonryVideoActionsBar';
import MasonryVideoMediaArea from './MasonryVideoMediaArea';
import { useMasonryVideo } from './useMasonryVideo';

const MASONRY_TILE_RADIUS_CLASS = 'rounded-card';

type BaseIngredientActions = ReturnType<typeof useIngredientActions>;
type RepostVariant = ReturnType<typeof useRepostVariant>;
type VideoTranslation = ReturnType<typeof useVideoTranslation>;
type IngredientActions = Omit<BaseIngredientActions, 'handlers'> &
  Omit<RepostVariant, 'handleRepostVariant' | 'isAwaitingVersions'> &
  Omit<VideoTranslation, 'handleTranslate' | 'isAwaitingVersions'> & {
    handlers: BaseIngredientActions['handlers'] &
      Pick<RepostVariant, 'handleRepostVariant'> &
      Pick<VideoTranslation, 'handleTranslate'>;
  };

// An intersection, not `interface … extends`: a workspace that cannot
// resolve `MasonryVideoProps` then degrades to `any` instead of an empty type.
type MasonryVideoTileProps = MasonryVideoProps & {
  /** Present only when the tile offers actions. */
  actions?: IngredientActions;
};

/**
 * A read-only tile (public galleries and profiles) never calls
 * `useIngredientActions`: that hook reads the app's elements, brand, socket
 * and service contexts, which pages without the app's providers do not mount.
 */
export default function MasonryVideo(
  props: MasonryVideoProps,
): React.ReactElement {
  if (props.isActionsEnabled === false) {
    return <MasonryVideoTile {...props} />;
  }

  return <MasonryVideoWithActions {...props} />;
}

function MasonryVideoWithActions(props: MasonryVideoProps): React.ReactElement {
  const actions = useIngredientActions({
    initialGeneratingCaptions: props.isGeneratingCaptions ?? false,
    initialPortraiting: props.isPortraiting ?? false,
    onDeleteIngredient: props.onDeleteIngredient,
    onPublishIngredient: props.onPublishIngredient,
    onRefresh: props.onRefresh,
  });

  const {
    handleRepostVariant,
    isAwaitingVersions: isAwaitingRepostVariant,
    ...repostVariant
  } = useRepostVariant({
    onRefresh: props.onRefresh,
  });

  const {
    handleTranslate,
    isAwaitingVersions: isAwaitingTranslations,
    ...videoTranslation
  } = useVideoTranslation({
    onRefresh: props.onRefresh,
  });

  // An unmounted tile stops listening, so it stays until its versions end.
  const hasPendingAction =
    isAwaitingRepostVariant ||
    isAwaitingTranslations ||
    Boolean(actions.upscaleConfirmData) ||
    Boolean(actions.extendConfirmData) ||
    Boolean(repostVariant.repostVariantIngredient) ||
    Boolean(videoTranslation.translateIngredient) ||
    Object.values(actions.actionStates).some(Boolean);

  return (
    <>
      {hasPendingAction ? <MasonryTilePin id={props.video.id} /> : null}
      <MasonryVideoTile
        {...props}
        actions={{
          ...actions,
          ...repostVariant,
          ...videoTranslation,
          handlers: {
            ...actions.handlers,
            handleRepostVariant,
            handleTranslate,
          },
        }}
      />
    </>
  );
}

function MasonryVideoTile({
  actions,
  transformActions,
  accessibleLabel,
  video,
  isSelected = false,
  isScrollFocused = false,
  isActionsEnabled = true,
  isFormatCompatible = true,
  isPublicGallery = false,
  isPublicProfile = false,
  isPortraiting = false,
  isGeneratingCaptions = false,
  isMirroring = false,
  isReversing = false,
  isContainerHovered = true,
  onShareIngredient,
  onClickIngredient,
  onToggleSelection,
  onVoteIngredient,
  onToggleFavorite,
  onCopyPrompt,
  onReprompt,
  onGenerateCaptions,
  onMarkArchived,
  onMarkValidated,
  onMarkRejected,
  onSeeDetails,
  onOpenFullSize,
  onRename,
  onReverse,
  onMirror,
  onUpdateParent,
  onImageLoad,
  onMediaError,
  onScopeChange,
  onRefresh,
  onOpenInEditor,
  onResize,
  isDragEnabled = true,
  onHoverChange,
  previewRetryRevision,
}: MasonryVideoTileProps): React.ReactElement {
  const {
    videoRef,
    isHovered,
    isProcessing,
    isFailed,
    isUnavailable,
    isExpired,
    isFleetNsfwLocked,
    isInteractionBlocked,
    hasPosterThumbnail,
    posterImageUrl,
    ingredientUrl,
    metadata,
    metadataLabel,
    handleDownload,
    handleMouseHover,
    handleQuickActionsMouseEnter,
    handleQuickActionsMouseLeave,
    handleIngredientDrop,
    handleMediaDragStart,
  } = useMasonryVideo({
    video,
    isContainerHovered,
    isDragEnabled,
    onUpdateParent,
    onHoverChange,
    previewRetryRevision,
  });

  const [isFocused, setIsFocused] = useState(false);
  const failureReason = getIngredientFailureReason(video);

  const content = (
    <div
      onFocusCapture={(event) =>
        setIsFocused(!isHovered || event.target.matches(':focus-visible'))
      }
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setIsFocused(false);
          if (!isHovered) handleMouseHover(false);
        }
      }}
      onMouseEnter={() => !isInteractionBlocked && handleMouseHover(true)}
      onMouseLeave={(e) => !isInteractionBlocked && handleMouseHover(false, e)}
      data-masonry-item="true"
      data-motion={isSelected ? 'allow' : undefined}
      data-ingredient-id={video.id}
      data-state={isHovered ? 'hovered' : 'idle'}
      className={cn(
        'group/tile relative block w-full cursor-pointer rounded-card bg-card shadow-border transition-shadow duration-200 hover:shadow-border-strong',
        isScrollFocused && SCROLL_FOCUS_SURFACE_CLASS,
        isSelected && SELECTED_CARD_CLASS,
        isFleetNsfwLocked && 'cursor-not-allowed',
        isFormatCompatible ? '' : 'opacity-50',
      )}
    >
      {/* Inner wrapper with overflow-hidden for media clipping */}
      <div className={cn('overflow-hidden', MASONRY_TILE_RADIUS_CLASS)}>
        <MasonryBrandLogo
          ingredient={video}
          isPublicGallery={isPublicGallery}
          isPublicProfile={isPublicProfile}
        />

        <MasonryVideoMediaArea
          accessibleLabel={accessibleLabel}
          video={video}
          metadata={metadata}
          isUnavailable={isUnavailable}
          isExpired={isExpired}
          isProcessing={isProcessing}
          isFailed={isFailed}
          failureReason={failureReason}
          isFleetNsfwLocked={isFleetNsfwLocked}
          isDragEnabled={isDragEnabled}
          hasUpdateParent={!!onUpdateParent}
          hasPosterThumbnail={hasPosterThumbnail}
          posterImageUrl={posterImageUrl}
          ingredientUrl={ingredientUrl}
          metadataLabel={metadataLabel}
          videoRef={videoRef}
          handleMediaDragStart={handleMediaDragStart}
          onClickIngredient={onClickIngredient}
          onRefresh={onRefresh}
          onImageLoad={onImageLoad}
          onMediaError={onMediaError}
          onReprompt={onReprompt}
        />
      </div>

      {(isHovered || isFocused) &&
      !isUnavailable &&
      !isExpired &&
      !isFleetNsfwLocked &&
      ingredientUrl ? (
        <VideoPreviewControls videoRef={videoRef} />
      ) : null}

      {isActionsEnabled && !isUnavailable && onToggleSelection && (
        <MasonrySelectionToggle
          ingredient={video}
          isSelected={isSelected}
          onToggleSelection={onToggleSelection}
        />
      )}

      {actions ? (
        <MasonryVideoActionsBar
          video={video}
          isHovered={isHovered}
          isActionsEnabled={isActionsEnabled}
          isUnavailable={isUnavailable}
          isPortraiting={isPortraiting}
          isGeneratingCaptions={isGeneratingCaptions}
          isMirroring={isMirroring}
          isReversing={isReversing}
          actionStates={
            transformActions
              ? {
                  ...actions.actionStates,
                  isUpscaling:
                    transformActions.isUpscaling &&
                    transformActions.upscalingSourceId === video.id,
                  isExtending:
                    transformActions.isExtending &&
                    transformActions.extendingSourceId === video.id,
                }
              : actions.actionStates
          }
          onMarkArchived={onMarkArchived}
          handlers={
            transformActions
              ? {
                  ...actions.handlers,
                  handleUpscale: async (ingredient: IIngredient) => {
                    await transformActions.onUpscale(ingredient);
                  },
                  handleExtend: (ingredient: IIngredient) => {
                    void transformActions.onExtend(ingredient);
                  },
                }
              : actions.handlers
          }
          handleDownload={handleDownload}
          handleQuickActionsMouseEnter={handleQuickActionsMouseEnter}
          handleQuickActionsMouseLeave={handleQuickActionsMouseLeave}
          onVoteIngredient={onVoteIngredient}
          onShareIngredient={onShareIngredient}
          onSeeDetails={onSeeDetails}
          onOpenFullSize={onOpenFullSize}
          onRename={onRename}
          onMarkValidated={onMarkValidated}
          onMarkRejected={onMarkRejected}
          onToggleFavorite={onToggleFavorite}
          onCopyPrompt={onCopyPrompt}
          onReprompt={onReprompt}
          onGenerateCaptions={onGenerateCaptions}
          onScopeChange={onScopeChange}
          onRefresh={onRefresh}
          onReverse={onReverse}
          onMirror={onMirror}
          onOpenInEditor={onOpenInEditor}
          onResize={onResize}
        />
      ) : null}
    </div>
  );

  const confirmBridge =
    isActionsEnabled && actions ? (
      <MasonryConfirmBridge
        upscaleConfirmData={
          transformActions ? null : actions.upscaleConfirmData
        }
        executeUpscale={actions.executeUpscale}
        clearUpscaleConfirm={actions.clearUpscaleConfirm}
        extendConfirmData={transformActions ? null : actions.extendConfirmData}
        executeExtend={actions.executeExtend}
        clearExtendConfirm={actions.clearExtendConfirm}
        repostVariantIngredient={actions.repostVariantIngredient}
        executeRepostVariant={actions.executeRepostVariant}
        clearRepostVariant={actions.clearRepostVariant}
        translateIngredient={actions.translateIngredient}
        executeTranslate={actions.executeTranslate}
        clearTranslate={actions.clearTranslate}
      />
    ) : null;

  // Wrap with drag/drop if enabled
  if (isDragEnabled && onUpdateParent) {
    return (
      <>
        <DropZoneIngredient
          ingredient={video as IIngredient}
          onDrop={handleIngredientDrop}
          isEnabled={!video.parent}
        >
          <DraggableIngredient ingredient={video as IIngredient}>
            {content}
          </DraggableIngredient>
        </DropZoneIngredient>
        {confirmBridge}
      </>
    );
  }

  return (
    <>
      {content}
      {confirmBridge}
    </>
  );
}
