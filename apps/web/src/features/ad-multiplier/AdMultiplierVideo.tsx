'use client';

import { useAuthorizedMediaPreview } from '@genfeedai/hooks/media/use-authorized-media-preview';
import {
  isPlaceholderPreviewUrl,
  isRasterPreviewUrl,
} from '@genfeedai/utils/media/ingredient-preview.util';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Badge } from '@ui/primitives/badge';
import type { AdMultiplierVideoProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

/** One side of the comparison: a video, what it is, and its name. */
export default function AdMultiplierVideo({
  caption,
  label,
  video,
  videoRef,
}: AdMultiplierVideoProps) {
  const grant = useAuthorizedMediaPreview(video);
  const url = (grant ? grant.url : video.ingredientUrl) ?? undefined;
  const poster = (grant ? grant.thumbnailUrl : video.thumbnailUrl) ?? undefined;
  const hasPoster =
    isRasterPreviewUrl(poster) && !isPlaceholderPreviewUrl(poster);
  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <div className="relative aspect-[9/16] w-full overflow-hidden rounded-lg bg-foreground/5">
        <VideoPlayer
          ariaLabel={`${label}: ${caption}`}
          className="size-full"
          key={video.id}
          mediaClassName="object-contain"
          src={url && !hasPoster && !url.includes('#') ? `${url}#t=0.001` : url}
          thumbnail={hasPoster ? poster : undefined}
          videoRef={videoRef}
        />
        <Badge
          className="pointer-events-none absolute top-2 left-2"
          variant="secondary"
        >
          {label}
        </Badge>
      </div>
      <figcaption className="truncate text-sm font-medium">
        {caption}
      </figcaption>
    </figure>
  );
}
