'use client';

import {
  formatEnumLabel,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import { useAuthorizedMediaPreview } from '@genfeedai/hooks/media/use-authorized-media-preview';
import { resolveIngredientAspectRatio } from '@genfeedai/utils/media/ingredient-aspect-ratio.util';
import { getIngredientFailureReason } from '@genfeedai/utils/media/ingredient-ledger.util';
import { isRasterPreviewUrl } from '@genfeedai/utils/media/ingredient-preview.util';
import { isVideoIngredient } from '@genfeedai/utils/media/ingredient-type.util';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import MediaPlayer from '@ui/media-player/MediaPlayer';
import { Skeleton } from '@ui/primitives/skeleton';
import { useTranslations } from 'next-intl';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import type { RunMediaProps } from '@/features/workflows/props/run-detail.props';
import { useIngredientMediaUrl } from '@/hooks/media/use-ingredient-media-url';

const DEFAULT_ASPECT_RATIO = '16 / 9';
const AUDIO_CATEGORIES: readonly IngredientCategory[] = [
  IngredientCategory.AUDIO,
  IngredientCategory.MUSIC,
  IngredientCategory.VOICE,
];

function RunMediaNote({ children }: { children: string }) {
  return (
    <p className="flex min-h-40 items-center justify-center bg-muted p-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** One asset a run made, at full size: video and sound play, pictures show. */
export default function RunMedia({
  ingredient,
  isLoading,
  output,
}: RunMediaProps) {
  const translate = useTranslations('pages.automation.workflows.runDetail');
  const url = useIngredientMediaUrl(ingredient);
  const grant = useAuthorizedMediaPreview(ingredient ?? null);

  if (output.isDeleted) {
    return <RunMediaNote>{translate('outputDeleted')}</RunMediaNote>;
  }
  if (!ingredient && isLoading) {
    return <Skeleton className="h-80 w-full rounded-none" />;
  }
  if (!ingredient) {
    return <RunMediaNote>{translate('outputUnavailable')}</RunMediaNote>;
  }
  if (ingredient.status === IngredientStatus.FAILED) {
    return (
      <RunMediaNote>
        {getIngredientFailureReason(ingredient) ?? translate('outputFailed')}
      </RunMediaNote>
    );
  }
  if (ingredient.status === IngredientStatus.PROCESSING) {
    return <RunMediaNote>{translate('outputProcessing')}</RunMediaNote>;
  }

  const name =
    ingredient.metadataLabel ||
    formatEnumLabel(output.category) ||
    output.category;

  if (AUDIO_CATEGORIES.includes(ingredient.category)) {
    return (
      <div className="p-4">
        <MediaPlayer label={name} src={url} variant="inspector" />
      </div>
    );
  }

  const isVideo = isVideoIngredient(ingredient);
  const thumbnailUrl = grant?.thumbnailUrl ?? undefined;
  const poster = isRasterPreviewUrl(thumbnailUrl) ? thumbnailUrl : undefined;

  const aspectRatio =
    resolveIngredientAspectRatio(ingredient) ?? DEFAULT_ASPECT_RATIO;

  return (
    <div className="flex justify-center bg-muted">
      <div
        className="relative"
        // As wide as the page allows, and never taller than most of the
        // window: a portrait video gets narrower instead.
        style={{
          aspectRatio,
          width: `min(100%, calc(70dvh * ${aspectRatio}))`,
        }}
      >
        {isVideo && url ? (
          <VideoPlayer
            ariaLabel={name}
            className="size-full"
            mediaClassName="object-contain"
            // With no poster, ask for the first frame, so the player opens on
            // a picture instead of a black box.
            src={poster || url.includes('#') ? url : `${url}#t=0.001`}
            thumbnail={poster}
          />
        ) : (
          <IngredientThumbnail
            alt={name}
            className="object-contain"
            ingredient={ingredient}
            sizes="(min-width: 1024px) 60rem, 100vw"
          />
        )}
      </div>
    </div>
  );
}
