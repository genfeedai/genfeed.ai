'use client';

import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import VideoPreviewControls from '@ui/masonry/shared/VideoPreviewControls';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@ui/primitives/hover-card';
import { type ReactNode, useRef } from 'react';

interface IngredientVideoHoverPreviewProps {
  /** CSS `aspect-ratio` of the video, such as `1080 / 1920`. Landscape when unknown. */
  aspectRatio?: string;
  children: ReactNode;
  label: string;
  videoUrl: string;
}

const PORTRAIT_WIDTH_PX = 220;
const LANDSCAPE_WIDTH_PX = 360;

function isPortraitRatio(aspectRatio: string | undefined): boolean {
  if (!aspectRatio) {
    return false;
  }
  const [width, height] = aspectRatio.split('/').map((part) => Number(part));
  return Number.isFinite(width) && Number.isFinite(height) && height > width;
}

/**
 * Hovering a video row's thumbnail plays the video in a larger card, so a row
 * can be judged without opening the asset. The player mounts only while the
 * card is open: it starts muted when the pointer arrives and is gone when it
 * leaves. The sound button on the video turns sound on with a click.
 */
export default function IngredientVideoHoverPreview({
  aspectRatio,
  children,
  label,
  videoUrl,
}: IngredientVideoHoverPreviewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const width = isPortraitRatio(aspectRatio)
    ? PORTRAIT_WIDTH_PX
    : LANDSCAPE_WIDTH_PX;

  return (
    <HoverCard closeDelay={50} openDelay={150}>
      <HoverCardTrigger asChild>
        <div className="w-fit" data-testid="ingredient-video-hover-trigger">
          {children}
        </div>
      </HoverCardTrigger>
      <HoverCardContent
        align="start"
        className="w-auto overflow-hidden p-1"
        data-testid="ingredient-video-hover-preview"
        side="right"
      >
        <div
          className="relative overflow-hidden rounded-lg"
          style={{ aspectRatio: aspectRatio ?? '16 / 9', width }}
        >
          <VideoPlayer
            ariaLabel={label}
            config={{
              autoPlay: true,
              controls: false,
              loop: true,
              muted: true,
              playsInline: true,
              preload: 'auto',
            }}
            mediaClassName="object-cover"
            src={videoUrl}
            videoRef={videoRef}
          />
          <VideoPreviewControls videoRef={videoRef} />
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}
