'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { MASONRY_MEDIA_HOVER_CLASS } from '@ui/masonry/shared/masonry-hover-motion';
import { Button } from '@ui/primitives/button';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { useState } from 'react';
import MediaTile from '@/components/media-tile/MediaTile';
import type { AgentStartTileProps } from '@/features/agents/props/agent-start-screen.props';

// Few tiles have a video, and the signed-out page loads this file first.
const VideoPlayer = dynamic(
  () => import('@ui/display/video-player/VideoPlayer'),
  { ssr: false },
);

const VIDEO_CONFIG = {
  autoPlay: true,
  controls: false,
  loop: true,
  muted: true,
  playsInline: true,
  // The player shows no spinner over the picture without a preload.
  preload: 'none',
} as const;

/**
 * One picture that sends its prompt. Like a Library tile it plays the item's
 * own video under the pointer; the player exists only then, and a video that
 * cannot play leaves the picture.
 */
export function AgentStartTile({
  isPageLoaded,
  onPictureError,
  onSend,
  picture: {
    aspectRatio,
    description,
    focus,
    label,
    pictureUrl,
    prompt,
    videoUrl,
  },
}: AgentStartTileProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const playedUrl = isHovered && videoUrl !== failedUrl ? videoUrl : undefined;

  return (
    <MediaTile
      className="h-full"
      kind={description}
      testId="agent-start-card"
      title={label}
    >
      {/* Fills a tile that has a height, and shapes one that has none. */}
      <div
        className="relative h-full w-full overflow-hidden bg-muted"
        style={{ aspectRatio }}
      >
        <div
          className={cn('size-full', MASONRY_MEDIA_HOVER_CLASS)}
          data-motion="allow"
        >
          {isPageLoaded ? (
            <Image
              alt=""
              className="object-cover"
              fill
              loading="lazy"
              onError={onPictureError}
              sizes="(min-width: 1024px) 34rem, 100vw"
              src={pictureUrl}
              // A shortened tile cuts below, where the title is.
              style={{ objectPosition: focus ?? 'top' }}
              // Trend pictures come from any social network's own host.
              unoptimized
            />
          ) : null}
          {playedUrl ? (
            <VideoPlayer
              ariaLabel={label}
              config={VIDEO_CONFIG}
              mediaClassName="object-cover object-top"
              mediaProps={{ onError: () => setFailedUrl(playedUrl) }}
              src={playedUrl}
            />
          ) : null}
        </div>
      </div>
      <SimpleTooltip
        contentClassName="line-clamp-4 max-w-xs whitespace-normal break-words text-left leading-snug"
        label={description ?? label}
        position="top"
      >
        <Button
          ariaLabel={label}
          className="absolute inset-0 z-10 size-full"
          onClick={() => onSend(prompt)}
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        />
      </SimpleTooltip>
    </MediaTile>
  );
}
