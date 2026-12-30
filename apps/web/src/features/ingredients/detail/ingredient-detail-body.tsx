'use client';

import type { ICredential, IIngredient } from '@genfeedai/contracts/interfaces';
import { isVideoIngredient } from '@genfeedai/helpers/media/ingredient-type.helper';
import { EnvironmentService } from '@services/core/environment.service';
import {
  LazyModalTextOverlay,
  LazyModalTrim,
} from '@/components/lazy/modal/LazyModal';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';
import IngredientDetailImage from '@/features/ingredients/detail-image/IngredientDetailImage';
import IngredientDetailVideo from '@/features/ingredients/detail-video/IngredientDetailVideo';
import type {
  IngredientDetailImageProps,
  IngredientDetailVideoProps,
} from '@/props/content/ingredient.props';

type Props = {
  ingredient: IIngredient;
  childIngredients: IIngredient[];
  credentials: ICredential[] | undefined;
  isTrimModalOpen: boolean;
  isUpdating: boolean;
  handlers: {
    handlePublish: (ingredient: IIngredient, platform: string) => void;
    handleDownload: (ingredient: IIngredient) => Promise<void>;
    handleReverse: (ingredient: IIngredient) => void;
    handleMirror: (ingredient: IIngredient) => void;
    handleConvertToGif: (ingredient: IIngredient) => void;
    handleGenerateCaptions: (ingredient: IIngredient) => void;
    handleAddTextOverlay: (ingredient: IIngredient) => void;
    handleCopyPrompt: (ingredient: IIngredient) => void;
    handleReprompt: (ingredient: IIngredient) => void;
    handleConvertToVideo: (ingredient: IIngredient) => void;
    handleUseAsVideoReference: (ingredient: IIngredient) => void;
  };
  loadingStates: {
    isPublishing: boolean;
    isDownloading: boolean;
    isUpscaling: boolean;
    isCloning: boolean;
    isReversing: boolean;
    isMirroring: boolean;
    isPortraiting: boolean;
    isConverting: boolean;
    isGeneratingCaptions: boolean;
    isAddingTextOverlay: boolean;
    isConvertingToVideo: boolean;
  };
  onReload: () => Promise<void>;
  onShareVideo: () => void;
  onTrimVideo: () => void;
  onUpdateSharing: (field: string, value: boolean | string) => Promise<void>;
  onUpdateMetadata: (field: string, value: string) => Promise<void>;
  onTrimConfirm: (startTime: number, endTime: number) => Promise<void>;
  onTrimClose: () => void;
};

export default function IngredientDetailBody({
  ingredient,
  childIngredients,
  credentials,
  isTrimModalOpen,
  isUpdating,
  handlers,
  loadingStates,
  onReload,
  onShareVideo,
  onTrimVideo,
  onUpdateSharing,
  onUpdateMetadata,
  onTrimConfirm,
  onTrimClose,
}: Props) {
  const isAgentAvailable = useIsAppAvailable('agent');

  return (
    <>
      <div className="grid h-full grid-cols-1 items-start gap-6 p-6 xl:grid-cols-2">
        {isVideoIngredient(ingredient) ? (
          <IngredientDetailVideo
            video={ingredient}
            childIngredients={childIngredients}
            credentials={credentials}
            onReload={onReload}
            onShareVideo={
              onShareVideo as IngredientDetailVideoProps['onShareVideo']
            }
            onTrimVideo={
              onTrimVideo as IngredientDetailVideoProps['onTrimVideo']
            }
            onPublishVideo={
              handlers.handlePublish as IngredientDetailVideoProps['onPublishVideo']
            }
            onDownloadVideo={
              handlers.handleDownload as IngredientDetailVideoProps['onDownloadVideo']
            }
            onReverseVideo={handlers.handleReverse}
            onMirrorVideo={handlers.handleMirror}
            onConvertToGif={handlers.handleConvertToGif}
            onGenerateCaptions={handlers.handleGenerateCaptions}
            onAddTextOverlay={handlers.handleAddTextOverlay}
            onCopyPrompt={handlers.handleCopyPrompt}
            onReprompt={handlers.handleReprompt}
            onUpdateSharing={onUpdateSharing}
            onUpdateMetadata={onUpdateMetadata}
            isPublishing={loadingStates.isPublishing}
            isDownloading={loadingStates.isDownloading}
            isUpscaling={loadingStates.isUpscaling}
            isCloning={loadingStates.isCloning}
            isReversing={loadingStates.isReversing}
            isMirroring={loadingStates.isMirroring}
            isPortraiting={loadingStates.isPortraiting}
            isConverting={loadingStates.isConverting}
            isGeneratingCaptions={loadingStates.isGeneratingCaptions}
            isAddingTextOverlay={loadingStates.isAddingTextOverlay}
            isUpdating={isUpdating}
          />
        ) : (
          <IngredientDetailImage
            image={ingredient}
            childIngredients={childIngredients}
            onShareImage={
              onShareVideo as IngredientDetailImageProps['onShareImage']
            }
            onPublishImage={
              handlers.handlePublish as IngredientDetailImageProps['onPublishImage']
            }
            onDownloadImage={
              handlers.handleDownload as IngredientDetailImageProps['onDownloadImage']
            }
            onConvertToVideo={handlers.handleConvertToVideo}
            onUseAsVideoReference={
              isAgentAvailable ? handlers.handleUseAsVideoReference : undefined
            }
            onCopyPrompt={handlers.handleCopyPrompt}
            onReprompt={handlers.handleReprompt}
            onUpdateSharing={onUpdateSharing}
            onUpdateMetadata={onUpdateMetadata}
            isPublishing={loadingStates.isPublishing}
            isDownloading={loadingStates.isDownloading}
            isUpscaling={loadingStates.isUpscaling}
            isCloning={loadingStates.isCloning}
            isConvertingToVideo={loadingStates.isConvertingToVideo}
            isUpdating={isUpdating}
          />
        )}
      </div>

      {isVideoIngredient(ingredient) && (
        <LazyModalTextOverlay
          key={ingredient.id}
          video={ingredient}
          onConfirm={onReload}
        />
      )}

      {isTrimModalOpen && isVideoIngredient(ingredient) && (
        <LazyModalTrim
          videoUrl={`${EnvironmentService.ingredientsEndpoint}/ingredients/${ingredient.id}`}
          videoId={ingredient.id}
          videoDuration={
            typeof ingredient.metadata === 'object'
              ? ingredient.metadata?.duration || 10
              : 10
          }
          onConfirm={onTrimConfirm}
          onClose={onTrimClose}
        />
      )}
    </>
  );
}
