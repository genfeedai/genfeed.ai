'use client';

import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { useAuthorizedMediaPreview } from '@genfeedai/hooks/media/use-authorized-media-preview';
import {
  isPlaceholderPreviewUrl,
  isRasterPreviewUrl,
} from '@genfeedai/utils/media/ingredient-preview.util';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import Spinner from '@ui/primitives/spinner';
import { Play } from 'lucide-react';
import Image from 'next/image';

interface LightboxMediaProps {
  item: IIngredient;
  isVideo: boolean;
}

interface LightboxSlideProps extends LightboxMediaProps {
  ariaLabel: string;
  isActive: boolean;
}

/**
 * The URL to show an ingredient from. A list row carries a media grant that is
 * still PENDING when the page loads, and the model's `ingredientUrl` is empty
 * until it is READY. The grid refreshes that grant in place; the viewer must
 * do the same instead of reading the stale row, which is what left it on a
 * placeholder with `0:00 / 0:00`.
 */
function useLightboxMedia(item: IIngredient) {
  const grant = useAuthorizedMediaPreview(item);
  const url = (grant ? grant.url : item.ingredientUrl) || undefined;
  // A granted asset's poster is the grant's signed thumbnail, never the stored
  // one. The model's `thumbnailUrl` getter returns a generic placeholder for
  // every video, so only a real image counts as a poster.
  const thumbnailUrl = grant
    ? (grant.thumbnailUrl ?? undefined)
    : item.thumbnailUrl;
  const poster =
    isRasterPreviewUrl(thumbnailUrl) && !isPlaceholderPreviewUrl(thumbnailUrl)
      ? thumbnailUrl
      : undefined;
  const isUnavailable =
    !url && (grant?.state === 'FAILED' || grant?.state === 'UNSUPPORTED');

  return { isUnavailable, poster, url };
}

export function LightboxSlide({
  ariaLabel,
  isActive,
  isVideo,
  item,
}: LightboxSlideProps) {
  const { isUnavailable, poster, url } = useLightboxMedia(item);
  const label = item.metadataLabel || 'Media';

  if (!url) {
    return (
      <div className="flex size-full items-center justify-center bg-card text-sm text-muted-foreground">
        {isUnavailable ? 'Media unavailable' : <Spinner />}
      </div>
    );
  }

  if (isVideo) {
    return (
      <div
        className={
          'relative flex size-full items-center justify-center bg-black' /* design-system-allow-content-color -- video letterbox */
        }
      >
        <VideoPlayer
          ariaLabel={ariaLabel}
          isActive={isActive}
          src={url}
          thumbnail={poster}
          config={{
            autoPlay: false,
            controls: true,
            loop: false,
            muted: false,
            playsInline: true,
            preload: 'metadata',
          }}
          mediaProps={{ poster }}
        />
      </div>
    );
  }

  return (
    <div className="relative size-full">
      <Image
        src={url}
        alt={label}
        fill
        sizes="100vw"
        className="object-contain"
        unoptimized
      />
    </div>
  );
}

export function LightboxThumbnail({ isVideo, item }: LightboxMediaProps) {
  const { poster, url } = useLightboxMedia(item);
  // A video's grant is the video itself, which an image element cannot draw,
  // so only a real poster can stand in for it.
  const imageUrl = isVideo ? poster : url;

  if (!imageUrl) {
    return (
      <div className="flex size-full items-center justify-center bg-muted text-muted-foreground">
        {isVideo ? <Play aria-hidden="true" className="size-4" /> : null}
      </div>
    );
  }

  return (
    <Image
      src={imageUrl}
      alt={isVideo ? 'Video thumbnail' : (item.metadataLabel ?? 'Media')}
      fill
      sizes="96px"
      className="object-cover outline-media"
      unoptimized
    />
  );
}
