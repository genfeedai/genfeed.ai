'use client';

import {
  ButtonSize,
  ButtonVariant,
  formatEnumLabel,
  IngredientStatus,
  TransformationCategory,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IIngredient, IVideo } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { isAvatarVideoIngredient } from '@genfeedai/helpers/media/ingredient-type.helper';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import ExpiredVideoNotice from '@ui/masonry/shared/ExpiredVideoNotice';
import { Button } from '@ui/primitives/button';
import LoadingOverlay from '@ui/primitives/loading-overlay';
import IngredientQuickActions from '@ui/quick-actions/actions/IngredientQuickActions';
import { Film, Scissors } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode, RefObject } from 'react';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';

type VideoDetailFirstColumnProps = {
  currentVideo: IVideo;
  videoRef?: RefObject<HTMLVideoElement | null>;
  isPortrait: boolean;
  childIngredients: IIngredient[];
  onSeeDetails?: (video: IVideo) => void;
  onShowChildren: () => void;
  onConvertToGif?: (video: IVideo) => void;
  onReverseVideo?: (video: IVideo) => void;
  onPortraitVideo?: (video: IVideo) => void;
  onMirrorVideo?: (video: IVideo) => void;
  onTranslateVideo?: (video: IIngredient) => void;
  onTrimVideo?: (video: IVideo) => void;
  onCloneVideo?: (video: IVideo) => void;
  onUpscaleVideo?: (video: IVideo) => void;
  onPublishVideo?: (video: IVideo, platform: string) => void;
  onGenerateCaptions?: (video: IVideo) => void;
  onAddTextOverlay?: (video: IVideo) => void;
  onShareVideo?: (video: IVideo) => void;
  onDownloadVideo?: (
    video: IVideo,
  ) => undefined | Promise<undefined | Window | null | undefined>;
  onCopyPrompt?: (video: IVideo) => void;
  onReprompt?: (video: IVideo) => void;
  onUsePrompt?: (video: IVideo) => void;
  isConverting?: boolean;
  isReversing?: boolean;
  isPortraiting?: boolean;
  isMirroring?: boolean;
  isTrimming?: boolean;
  isCloning?: boolean;
  isVoting?: boolean;
  isDownloading?: boolean;
  isUpscaling?: boolean;
  isPublishing?: boolean;
  isGeneratingCaptions?: boolean;
  isAddingTextOverlay?: boolean;
};

export default function VideoDetailFirstColumn({
  currentVideo,
  videoRef,
  isPortrait,
  childIngredients,
  onSeeDetails,
  onShowChildren,
  onConvertToGif,
  onReverseVideo,
  onPortraitVideo,
  onMirrorVideo,
  onTranslateVideo,
  onTrimVideo,
  onCloneVideo,
  onUpscaleVideo,
  onPublishVideo,
  onGenerateCaptions,
  onAddTextOverlay,
  onShareVideo,
  onDownloadVideo,
  onCopyPrompt,
  onReprompt,
  onUsePrompt,
  isConverting,
  isReversing,
  isPortraiting,
  isMirroring,
  isTrimming,
  isCloning,
  isDownloading,
  isUpscaling,
  isPublishing,
  isGeneratingCaptions,
  isAddingTextOverlay,
}: VideoDetailFirstColumnProps) {
  const { href } = useOrgUrl();
  const isEditorAvailable = useIsAppAvailable('editor');
  const isClipperAvailable = useIsAppAvailable('clipper');
  const finish = useTranslations('pages.studioEditor.finish');
  const isAvatar = isAvatarVideoIngredient(currentVideo);
  const translate = useTranslations('pages.library.videoDetail');

  return (
    <div className="min-w-0 space-y-4">
      <div
        className={cn(
          'relative overflow-hidden shadow-lg group opacity-80 hover:opacity-100',
          'transition-opacity duration-300 max-h-[70vh] flex items-center justify-center w-fit mx-auto',
          isPortrait ? 'max-w-2xl' : 'max-w-4xl',
        )}
      >
        {currentVideo.storageExpiredAt ? (
          <div className="relative flex min-h-48 min-w-64 items-center justify-center bg-tertiary p-6">
            <ExpiredVideoNotice
              className="static"
              ingredientId={currentVideo.id}
            />
          </div>
        ) : (
          <VideoPlayer
            videoRef={videoRef}
            src={currentVideo.ingredientUrl}
            thumbnail={currentVideo.thumbnailUrl}
          />
        )}

        {currentVideo.status === IngredientStatus.PROCESSING && (
          <LoadingOverlay message="Processing video…" />
        )}
      </div>

      {childIngredients && childIngredients.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-semibold text-foreground/80">
            {translate('availableVersions')}
          </h4>

          <div className="flex flex-wrap gap-2">
            {childIngredients.reduce<ReactNode[]>((acc, child) => {
              if (
                child.transformations?.includes(
                  TransformationCategory.CAPTIONED,
                )
              ) {
                acc.push(
                  <Button
                    key={child.id}
                    withWrapper={false}
                    onClick={() => onSeeDetails?.(child as IVideo)}
                    variant={ButtonVariant.SECONDARY}
                    size={ButtonSize.SM}
                    ariaLabel={child.metadataLabel || 'Captioned Version'}
                  >
                    <span className="text-xs">
                      {child.metadataLabel || 'Captioned Version'}
                    </span>
                  </Button>,
                );
              }
              return acc;
            }, [])}

            {childIngredients
              .filter(
                (child) =>
                  !child.transformations?.includes(
                    TransformationCategory.CAPTIONED,
                  ),
              )
              .slice(0, 3)
              .map((child) => {
                const childLabel =
                  child.metadataLabel ||
                  `${formatEnumLabel(child.category) ?? 'Ingredient'} Version`;

                return (
                  <Button
                    key={child.id}
                    withWrapper={false}
                    onClick={() => onSeeDetails?.(child as IVideo)}
                    variant={ButtonVariant.SECONDARY}
                    size={ButtonSize.SM}
                    ariaLabel={childLabel}
                  >
                    <span className="text-xs">{childLabel}</span>
                  </Button>
                );
              })}

            {childIngredients.length > 4 && (
              <Button
                withWrapper={false}
                onClick={onShowChildren}
                variant={ButtonVariant.GHOST}
                size={ButtonSize.SM}
                ariaLabel={translate('viewMoreVersions')}
              >
                <span className="text-xs">
                  {translate('moreVersions', {
                    count: childIngredients.length - 4,
                  })}
                </span>
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Artifact-first entries into Studio's Editor timeline and Clips. The
          links must stay org/brand-scoped — unscoped Studio routes 404 outside
          the shell. */}
      {isEditorAvailable || isClipperAvailable ? (
        <div className="flex flex-wrap gap-2">
          {isEditorAvailable ? (
            <Link
              href={href(
                `${APP_ROUTES.STUDIO.EDITOR}?${isAvatar ? 'avatar' : 'video'}=${currentVideo.id}`,
              )}
              className="inline-flex items-center gap-2 px-4 py-2 rounded bg-primary/10 text-primary hover:bg-primary/20 transition-colors text-sm font-medium"
            >
              <Film className="size-4" />
              {isAvatar ? finish('title') : translate('editInStudio')}
            </Link>
          ) : null}
          {isClipperAvailable ? (
            <Link
              href={href(
                `${APP_ROUTES.STUDIO.CLIPPER}?video=${currentVideo.id}`,
              )}
              className="inline-flex items-center gap-2 px-4 py-2 rounded bg-primary/10 text-primary hover:bg-primary/20 transition-colors text-sm font-medium"
            >
              <Scissors className="size-4" />
              {translate('makeClips')}
            </Link>
          ) : null}
        </div>
      ) : null}

      {/* Quick Actions */}
      <IngredientQuickActions
        isAddingTextOverlay={isAddingTextOverlay}
        isCloning={isCloning}
        isConverting={isConverting}
        isDownloading={isDownloading}
        isGeneratingCaptions={isGeneratingCaptions}
        isMirroring={isMirroring}
        isPortraiting={isPortraiting}
        isPublishing={isPublishing}
        isReversing={isReversing}
        isTrimming={isTrimming}
        isUpscaling={isUpscaling}
        onAddTextOverlay={onAddTextOverlay}
        onClone={onCloneVideo}
        onConvertToGif={onConvertToGif}
        onDownload={onDownloadVideo}
        onGenerateCaptions={onGenerateCaptions}
        onMirror={onMirrorVideo}
        onPortrait={onPortraitVideo}
        onPublish={onPublishVideo}
        onReverse={onReverseVideo}
        onCopy={onCopyPrompt}
        onReprompt={onReprompt}
        onUsePrompt={onUsePrompt}
        onSeeDetails={onSeeDetails}
        onShare={onShareVideo}
        onTranslate={onTranslateVideo}
        onTrim={onTrimVideo}
        onUpscale={onUpscaleVideo}
        selectedIngredient={currentVideo}
      />
    </div>
  );
}
