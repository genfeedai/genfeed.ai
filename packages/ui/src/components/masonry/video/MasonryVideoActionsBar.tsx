'use client';

import type { AssetScope, IngredientFormat } from '@genfeedai/contracts';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { IIngredient, IVideo } from '@genfeedai/contracts/interfaces';
import type { MasonryActionStates } from '@genfeedai/contracts/interfaces/hooks/hooks.interface';
import { getMasonryActionsBarClassName } from '@ui/masonry/shared/masonry-actions-visibility';
import { Button } from '@ui/primitives/button';
import IngredientQuickActions from '@ui/quick-actions/actions/IngredientQuickActions';
import { ThumbsUp } from 'lucide-react';
import type { MouseEvent } from 'react';

type VideoActionHandlers = {
  handlePublish: (ingredient: IVideo) => void;
  handleUpscale: (ingredient: IVideo) => void;
  handleExtend: (ingredient: IVideo) => void;
  handleClone: (ingredient: IVideo) => void;
  handleDelete: (ingredient: IVideo) => void;
  handleRestore: (ingredient: IVideo) => void;
  handleConvertToGif: (ingredient: IVideo) => void;
  handlePortrait: (ingredient: IVideo) => void;
  handleSquare: (ingredient: IVideo) => void;
  handleLandscape: (ingredient: IVideo) => void;
  handleReverse: (ingredient: IVideo) => void;
  handleMirror: (ingredient: IVideo) => void;
  handleRepostVariant: (ingredient: IVideo) => void;
  handleTranslate: (ingredient: IVideo) => void;
  handleMarkArchived: (ingredient: IVideo) => void;
  handleMarkRejected: (ingredient: IVideo) => void;
  handleMarkValidated: (ingredient: IVideo) => void;
  handleCopyPrompt: (ingredient: IVideo) => void;
  handleReprompt: (ingredient: IVideo) => void;
  handleShare: (ingredient: IVideo) => void;
};

type MasonryVideoActionsBarProps = {
  video: IVideo;
  isHovered: boolean;
  isActionsEnabled: boolean;
  isUnavailable: boolean;
  isPortraiting: boolean;
  isGeneratingCaptions: boolean;
  isMirroring: boolean;
  isReversing: boolean;
  actionStates: MasonryActionStates;
  handlers: VideoActionHandlers;
  handleDownload: (
    ingredient: IIngredient,
  ) => Promise<Window | null | undefined> | undefined;
  handleQuickActionsMouseEnter: () => void;
  handleQuickActionsMouseLeave: (e: MouseEvent) => void;
  onVoteIngredient?: (ingredient: IVideo) => void;
  onShareIngredient?: (ingredient: IVideo) => void;
  onSeeDetails?: (ingredient: IVideo) => void;
  onOpenFullSize?: (ingredient: IVideo) => void;
  onRename?: (ingredient: IVideo) => void;
  onMarkArchived?: (ingredient: IVideo) => void;
  onMarkValidated?: (ingredient: IVideo) => void;
  onMarkRejected?: (ingredient: IVideo) => void;
  onToggleFavorite?: (ingredient: IVideo) => void;
  onCopyPrompt?: (ingredient: IVideo) => void;
  onReprompt?: (ingredient: IVideo) => void;
  onGenerateCaptions?: (ingredient: IVideo) => void;
  onScopeChange?: (scope: AssetScope, updatedItem?: IVideo) => void;
  onRefresh?: () => void;
  onReverse?: (ingredient: IVideo) => void;
  onMirror?: (ingredient: IVideo) => void;
  onOpenInEditor?: (ingredient: IVideo) => void;
  onResize?: (ingredient: IVideo, format: IngredientFormat) => void;
};

export default function MasonryVideoActionsBar({
  video,
  isHovered,
  isActionsEnabled,
  isUnavailable,
  isPortraiting,
  isGeneratingCaptions,
  isMirroring,
  isReversing,
  actionStates,
  handlers,
  handleDownload,
  handleQuickActionsMouseEnter,
  handleQuickActionsMouseLeave,
  onVoteIngredient,
  onShareIngredient,
  onSeeDetails,
  onOpenFullSize,
  onRename,
  onMarkArchived,
  onMarkValidated,
  onMarkRejected,
  onToggleFavorite,
  onCopyPrompt,
  onReprompt,
  onGenerateCaptions,
  onScopeChange,
  onRefresh,
  onReverse,
  onMirror,
  onOpenInEditor,
  onResize,
}: MasonryVideoActionsBarProps) {
  if (!isActionsEnabled) {
    return null;
  }

  return (
    <div className={getMasonryActionsBarClassName(isHovered)}>
      <div className="flex items-start justify-end gap-2">
        <div className="flex-shrink-0 flex items-center gap-2">
          {onVoteIngredient ? (
            <Button
              label={
                <>
                  <ThumbsUp />{' '}
                  <span className="tabular-nums">{video.totalVotes || 0}</span>
                </>
              }
              variant={ButtonVariant.DEFAULT}
              size={ButtonSize.SM}
              className={`${
                video.hasVoted
                  ? 'cursor-default bg-success text-success-foreground'
                  : ''
              } ${video.isVoteAnimating ? 'animate-vote' : ''}`}
              onClick={() => onVoteIngredient?.(video)}
            />
          ) : (
            !isUnavailable && (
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
                  selectedIngredient={video}
                  isPortraiting={isPortraiting}
                  isGeneratingCaptions={isGeneratingCaptions}
                  isMirroring={isMirroring}
                  isReversing={isReversing}
                  onPublish={handlers.handlePublish}
                  onShare={onShareIngredient || handlers.handleShare}
                  onUpscale={handlers.handleUpscale}
                  onExtend={handlers.handleExtend}
                  onClone={handlers.handleClone}
                  onDelete={handlers.handleDelete}
                  onRestore={handlers.handleRestore}
                  onConvertToGif={handlers.handleConvertToGif}
                  onPortrait={handlers.handlePortrait}
                  onSquare={handlers.handleSquare}
                  onLandscape={handlers.handleLandscape}
                  onReverse={onReverse || handlers.handleReverse}
                  onMirror={onMirror || handlers.handleMirror}
                  onRepostVariant={handlers.handleRepostVariant}
                  onTranslate={handlers.handleTranslate}
                  onOpenInEditor={onOpenInEditor}
                  onResize={onResize}
                  onSeeDetails={onSeeDetails}
                  onOpenFullSize={onOpenFullSize}
                  onRename={onRename}
                  onMarkArchived={onMarkArchived ?? handlers.handleMarkArchived}
                  onMarkValidated={
                    onMarkValidated || handlers.handleMarkValidated
                  }
                  onMarkRejected={onMarkRejected || handlers.handleMarkRejected}
                  onToggleFavorite={onToggleFavorite}
                  onCopy={onCopyPrompt || handlers.handleCopyPrompt}
                  onReprompt={onReprompt}
                  onGenerateCaptions={onGenerateCaptions}
                  onDownload={handleDownload}
                  onScopeChange={onScopeChange}
                  onRefresh={onRefresh}
                />
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
