'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { IImage, IIngredient } from '@genfeedai/contracts/interfaces';
import type { MasonryActionStates } from '@genfeedai/contracts/interfaces/hooks/hooks.interface';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { useIngredientActions } from '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions';
import type { MasonryImageProps } from '@genfeedai/props/content/masonry.props';
import MasonryUnavailableActions from '@ui/masonry/shared/MasonryUnavailableActions';
import { getMasonryActionsBarClassName } from '@ui/masonry/shared/masonry-actions-visibility';
import type { useIngredientDownloadHandler } from '@ui/masonry/shared/useMasonryHover';
import { Button } from '@ui/primitives/button';
import IngredientQuickActions from '@ui/quick-actions/actions/IngredientQuickActions';
import { ThumbsUp } from 'lucide-react';
import type { MouseEvent } from 'react';

type ImageActionHandlers = ReturnType<typeof useIngredientActions>['handlers'];

type MasonryImageActionsBarProps = {
  image: IImage;
  isActionsEnabled: boolean;
  /** Failed or still generating: there is no asset to act on yet. */
  isUnavailable?: boolean;
  showActions: boolean;
  actionStates: MasonryActionStates;
  handlers: ImageActionHandlers;
  handleDownload: ReturnType<typeof useIngredientDownloadHandler>;
  handleQuickActionsMouseEnter: () => void;
  handleQuickActionsMouseLeave: (e: MouseEvent) => void;
  onVoteIngredient?: MasonryImageProps['onVoteIngredient'];
  onPublishIngredient?: MasonryImageProps['onPublishIngredient'];
  onSeeDetails?: MasonryImageProps['onSeeDetails'];
  onOpenFullSize?: MasonryImageProps['onOpenFullSize'];
  onRename?: MasonryImageProps['onRename'];
  onShareIngredient?: MasonryImageProps['onShareIngredient'];
  onToggleFavorite?: MasonryImageProps['onToggleFavorite'];
  onCopyPrompt?: MasonryImageProps['onCopyPrompt'];
  onReprompt?: MasonryImageProps['onReprompt'];
  onConvertToVideo?: MasonryImageProps['onConvertToVideo'];
  onUseAsVideoReference?: MasonryImageProps['onUseAsVideoReference'];
  onCreateVariation?: MasonryImageProps['onCreateVariation'];
  onReverse?: MasonryImageProps['onReverse'];
  onMirror?: MasonryImageProps['onMirror'];
  onMarkValidated?: MasonryImageProps['onMarkValidated'];
  onMarkRejected?: MasonryImageProps['onMarkRejected'];
  onMarkArchived?: MasonryImageProps['onMarkArchived'];
  onScopeChange?: MasonryImageProps['onScopeChange'];
  onRefresh?: MasonryImageProps['onRefresh'];
};

interface VoteButtonProps {
  image: IImage;
  onVote: (image: IImage) => void;
}

function VoteButton({ image, onVote }: VoteButtonProps): React.ReactElement {
  return (
    <Button
      onClick={() => onVote(image)}
      label={
        <>
          <ThumbsUp />{' '}
          <span className="tabular-nums">{image.totalVotes || 0}</span>
        </>
      }
      variant={ButtonVariant.DEFAULT}
      size={ButtonSize.SM}
      className={cn(
        image.hasVoted && 'cursor-default bg-success text-success-foreground',
        image.isVoteAnimating && 'animate-vote',
      )}
    />
  );
}

interface QuickActionsWrapperProps {
  image: IImage;
  actionStates: MasonryActionStates;
  handlers: ImageActionHandlers;
  handleDownload: (ingredient: IIngredient) => Promise<undefined>;
  handleQuickActionsMouseEnter: () => void;
  handleQuickActionsMouseLeave: (e: MouseEvent) => void;
  onPublishIngredient?: MasonryImageProps['onPublishIngredient'];
  onSeeDetails?: MasonryImageProps['onSeeDetails'];
  onOpenFullSize?: MasonryImageProps['onOpenFullSize'];
  onRename?: MasonryImageProps['onRename'];
  onShareIngredient?: MasonryImageProps['onShareIngredient'];
  onToggleFavorite?: MasonryImageProps['onToggleFavorite'];
  onCopyPrompt?: MasonryImageProps['onCopyPrompt'];
  onReprompt?: MasonryImageProps['onReprompt'];
  onConvertToVideo?: MasonryImageProps['onConvertToVideo'];
  onUseAsVideoReference?: MasonryImageProps['onUseAsVideoReference'];
  onCreateVariation?: MasonryImageProps['onCreateVariation'];
  onReverse?: MasonryImageProps['onReverse'];
  onMirror?: MasonryImageProps['onMirror'];
  onMarkValidated?: MasonryImageProps['onMarkValidated'];
  onMarkRejected?: MasonryImageProps['onMarkRejected'];
  onMarkArchived?: MasonryImageProps['onMarkArchived'];
  onScopeChange?: MasonryImageProps['onScopeChange'];
  onRefresh?: MasonryImageProps['onRefresh'];
}

function QuickActionsWrapper({
  image,
  actionStates,
  handlers,
  handleDownload,
  handleQuickActionsMouseEnter,
  handleQuickActionsMouseLeave,
  onPublishIngredient,
  onSeeDetails,
  onOpenFullSize,
  onRename,
  onShareIngredient,
  onToggleFavorite,
  onCopyPrompt,
  onReprompt,
  onConvertToVideo,
  onUseAsVideoReference,
  onCreateVariation,
  onReverse,
  onMirror,
  onMarkValidated,
  onMarkRejected,
  onMarkArchived,
  onScopeChange,
  onRefresh,
}: QuickActionsWrapperProps): React.ReactElement {
  return (
    <div
      role="presentation"
      className="quick-actions-wrapper flex items-center gap-2"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseEnter={handleQuickActionsMouseEnter}
      onMouseLeave={handleQuickActionsMouseLeave}
    >
      <IngredientQuickActions
        {...actionStates}
        isMasonryCompact
        selectedIngredient={image}
        onPublish={onPublishIngredient}
        onUpscale={handlers.handleUpscale}
        onClone={handlers.handleClone}
        onSeeDetails={onSeeDetails}
        onOpenFullSize={onOpenFullSize}
        onRename={onRename}
        onShare={onShareIngredient || handlers.handleShare}
        onDelete={handlers.handleDelete}
        onRestore={handlers.handleRestore}
        onToggleFavorite={onToggleFavorite}
        onCopy={onCopyPrompt || handlers.handleCopyPrompt}
        onReprompt={onReprompt}
        onConvertToVideo={onConvertToVideo}
        onUseAsVideoReference={onUseAsVideoReference}
        onCreateVariation={onCreateVariation}
        onReverse={onReverse || handlers.handleReverse}
        onMirror={onMirror || handlers.handleMirror}
        onPortrait={handlers.handlePortrait}
        onSquare={handlers.handleSquare}
        onLandscape={handlers.handleLandscape}
        onMarkValidated={onMarkValidated || handlers.handleMarkValidated}
        onMarkRejected={onMarkRejected || handlers.handleMarkRejected}
        onMarkArchived={onMarkArchived || handlers.handleMarkArchived}
        onSetAsLogo={handlers.handleSetAsLogo}
        onSetAsBanner={handlers.handleSetAsBanner}
        onDownload={handleDownload}
        onScopeChange={onScopeChange}
        onRefresh={onRefresh}
      />
    </div>
  );
}

export default function MasonryImageActionsBar({
  image,
  isActionsEnabled,
  isUnavailable = false,
  showActions,
  actionStates,
  handlers,
  handleDownload,
  handleQuickActionsMouseEnter,
  handleQuickActionsMouseLeave,
  onVoteIngredient,
  onPublishIngredient,
  onSeeDetails,
  onOpenFullSize,
  onRename,
  onShareIngredient,
  onToggleFavorite,
  onCopyPrompt,
  onReprompt,
  onConvertToVideo,
  onUseAsVideoReference,
  onCreateVariation,
  onReverse,
  onMirror,
  onMarkValidated,
  onMarkRejected,
  onMarkArchived,
  onScopeChange,
  onRefresh,
}: MasonryImageActionsBarProps): React.ReactElement | null {
  if (!isActionsEnabled) {
    return null;
  }

  return (
    <div className={getMasonryActionsBarClassName(showActions)}>
      <div className="flex items-start justify-end gap-2">
        <div className="flex-shrink-0 flex items-center gap-2">
          {onVoteIngredient ? (
            <VoteButton image={image} onVote={onVoteIngredient} />
          ) : isUnavailable ? (
            <MasonryUnavailableActions
              isDeleting={actionStates.isDeleting}
              isRestoring={actionStates.isRestoring}
              onDelete={() => void handlers.handleDelete(image)}
              onRestore={
                image.isDeleted
                  ? () => void handlers.handleRestore(image)
                  : undefined
              }
              onMouseEnter={handleQuickActionsMouseEnter}
              onMouseLeave={handleQuickActionsMouseLeave}
            />
          ) : (
            <QuickActionsWrapper
              image={image}
              actionStates={actionStates}
              handlers={handlers}
              handleDownload={handleDownload}
              handleQuickActionsMouseEnter={handleQuickActionsMouseEnter}
              handleQuickActionsMouseLeave={handleQuickActionsMouseLeave}
              onPublishIngredient={onPublishIngredient}
              onSeeDetails={onSeeDetails}
              onOpenFullSize={onOpenFullSize}
              onRename={onRename}
              onShareIngredient={onShareIngredient}
              onToggleFavorite={onToggleFavorite}
              onCopyPrompt={onCopyPrompt}
              onReprompt={onReprompt}
              onConvertToVideo={onConvertToVideo}
              onUseAsVideoReference={onUseAsVideoReference}
              onCreateVariation={onCreateVariation}
              onReverse={onReverse}
              onMirror={onMirror}
              onMarkValidated={onMarkValidated}
              onMarkRejected={onMarkRejected}
              onMarkArchived={onMarkArchived}
              onScopeChange={onScopeChange}
              onRefresh={onRefresh}
            />
          )}
        </div>
      </div>
    </div>
  );
}
