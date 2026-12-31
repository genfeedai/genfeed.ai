'use client';

import { IngredientCategory } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useAuthorizedMediaPreview } from '@genfeedai/hooks/media/use-authorized-media-preview';
import { canOptimizeImageSource } from '@genfeedai/utils/media/image-optimization.util';
import {
  getIngredientPreviewUrl,
  hasImageFileExtension,
  isPlaceholderPreviewUrl,
  isRasterPreviewUrl,
} from '@genfeedai/utils/media/ingredient-preview.util';
import { isVideoIngredient } from '@genfeedai/utils/media/ingredient-type.util';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { FileText, ImageOff } from 'lucide-react';
import Image from 'next/image';
import { useState } from 'react';
import type { IngredientThumbnailProps } from '@/props/content/ingredient.props';

/** An image shown through the media grant the API issues, with a placeholder instead of a broken image. */
export default function IngredientThumbnail({
  alt,
  className,
  ingredient,
  isPriority,
  size,
  sizes,
  testId,
  title,
}: IngredientThumbnailProps) {
  const grant = useAuthorizedMediaPreview(ingredient ?? null);
  const isVideo = isVideoIngredient(ingredient ?? null);
  // A PDF has no picture of its own, and that is not a broken one.
  const isDocument = ingredient?.category === IngredientCategory.DOCUMENT;
  const FallbackIcon = isDocument ? FileText : ImageOff;
  // A URL can resolve and still fail to load (a video file, an expired grant);
  // the browser would then print the alt text in place of the image.
  const [failedSrcs, setFailedSrcs] = useState<string[]>([]);
  const markFailed = (failedUrl: string) => {
    setFailedSrcs((current) =>
      current.includes(failedUrl) ? current : [...current, failedUrl],
    );
  };

  // Prefer a raster thumbnail/poster image (640px WebP for images, poster frame
  // for videos) over the full-res image or a <video> element, while still
  // honoring pending/revoked media grants (`grant !== null && !grant.url`).
  const grantUrl = grant?.url ?? undefined;
  const isGrantRaster: boolean = isRasterPreviewUrl(grantUrl);
  const rawThumbnailCandidate =
    !grant || grant.url
      ? (grant?.thumbnailUrl ?? ingredient?.thumbnailUrl)
      : undefined;
  const thumbnailSrc = isRasterPreviewUrl(rawThumbnailCandidate)
    ? rawThumbnailCandidate
    : undefined;
  // A video's grant URL is the video file, never a poster, even when the URL
  // has no extension to say so.
  const primarySrc = grant
    ? isGrantRaster && !isVideo
      ? grantUrl
      : undefined
    : getIngredientPreviewUrl(ingredient);
  const rasterSrc =
    thumbnailSrc && !failedSrcs.includes(thumbnailSrc)
      ? thumbnailSrc
      : primarySrc;
  // The first frame of the playable file, read from the media grant or, with
  // no grant, from the ingredient's own URL.
  const playableUrl = grant
    ? grantUrl
    : (ingredient?.ingredientUrl ?? undefined);
  const isPlayableRaster: boolean = isRasterPreviewUrl(playableUrl);
  // A video's file is the video whatever its URL looks like: prod video URLs
  // have no extension, so only a URL that names an image rules it out.
  const isPlayableFile =
    Boolean(playableUrl) &&
    !isPlaceholderPreviewUrl(playableUrl) &&
    (isVideo ? !hasImageFileExtension(playableUrl) : !isPlayableRaster);
  const videoSrc = isVideo && isPlayableFile ? playableUrl : undefined;
  // The model returns a generic Genfeed image as the poster of every video
  // without a stored thumbnail. That is no poster: show the real first frame
  // and keep the placeholder only for when there is no playable file.
  const src =
    isPlaceholderPreviewUrl(rasterSrc) &&
    videoSrc &&
    !failedSrcs.includes(videoSrc)
      ? undefined
      : rasterSrc;

  if (!isDocument && src && !failedSrcs.includes(src)) {
    return (
      <Image
        alt={alt}
        className={className}
        data-testid={testId}
        onError={() => markFailed(src)}
        src={src}
        title={title}
        unoptimized={!canOptimizeImageSource(src)}
        {...(size === undefined
          ? { fill: true, priority: isPriority, sizes }
          : { height: size, priority: isPriority, width: size })}
      />
    );
  }

  if (videoSrc && !failedSrcs.includes(videoSrc)) {
    return (
      <SimpleTooltip label={title}>
        <span
          className={cn(
            'block overflow-hidden',
            size === undefined ? 'absolute inset-0' : 'shrink-0',
          )}
          data-testid={testId}
          style={size === undefined ? undefined : { height: size, width: size }}
        >
          <VideoPlayer
            ariaLabel={alt}
            config={{
              autoPlay: false,
              controls: false,
              loop: false,
              muted: true,
              playsInline: true,
              preload: 'metadata',
            }}
            mediaClassName={cn('object-cover', className)}
            mediaProps={{
              onError: () => markFailed(videoSrc),
              tabIndex: -1,
            }}
            src={`${videoSrc.split('#')[0]}#t=0.001`}
          />
        </span>
      </SimpleTooltip>
    );
  }

  return (
    <SimpleTooltip label={title}>
      <span
        aria-label={alt}
        className={cn(
          'flex items-center justify-center bg-tertiary text-muted-foreground',
          size === undefined ? 'absolute inset-0' : 'aspect-square shrink-0',
          className,
        )}
        data-testid={testId}
        role="img"
      >
        <FallbackIcon
          aria-hidden="true"
          className="size-2/3 max-h-24 min-h-3 min-w-3 max-w-24"
        />
      </span>
    </SimpleTooltip>
  );
}
