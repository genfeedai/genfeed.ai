'use client';

import type { IMetadata, IVideo } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import DropdownStatus from '@ui/dropdowns/status/DropdownStatus';
import ExpiredVideoNotice from '@ui/masonry/shared/ExpiredVideoNotice';
import MasonryFailureNotice from '@ui/masonry/shared/MasonryFailureNotice';
import { MASONRY_MEDIA_HOVER_CLASS } from '@ui/masonry/shared/masonry-hover-motion';
import Image from 'next/image';
import type { DragEvent, RefObject } from 'react';

type MasonryVideoMediaAreaProps = {
  accessibleLabel?: string;
  video: IVideo;
  metadata: IMetadata | null;
  isUnavailable: boolean;
  isExpired: boolean;
  isProcessing: boolean;
  isFailed: boolean;
  failureReason: string | null;
  isFleetNsfwLocked: boolean;
  isDragEnabled: boolean;
  hasUpdateParent: boolean;
  hasPosterThumbnail: boolean;
  /** The video's own poster, or null: a tile never borrows a generic picture. */
  posterImageUrl: string | null;
  ingredientUrl: string;
  metadataLabel: string | undefined;
  videoRef: RefObject<HTMLVideoElement | null>;
  handleMediaDragStart: (event: DragEvent<HTMLDivElement>) => void;
  onClickIngredient?: (video: IVideo) => void;
  onRefresh?: () => void;
  onImageLoad?: () => void;
  onMediaError?: () => void;
  onReprompt?: (video: IVideo) => void;
};

const ASPECT_RATIO_PAIR_PATTERN =
  /^\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*$/;

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function getAspectRatioStyle(
  metadata: IMetadata | null,
  video: IVideo,
): React.CSSProperties {
  if (isPositiveFinite(metadata?.width) && isPositiveFinite(metadata?.height)) {
    return { aspectRatio: `${metadata.width} / ${metadata.height}` };
  }

  const record = video as unknown as {
    aspectRatio?: unknown;
    height?: unknown;
    width?: unknown;
  };
  if (isPositiveFinite(record.width) && isPositiveFinite(record.height)) {
    return { aspectRatio: `${record.width} / ${record.height}` };
  }

  const rawRatio =
    (metadata as { aspectRatio?: unknown } | null)?.aspectRatio ??
    record.aspectRatio;
  if (isPositiveFinite(rawRatio)) {
    return { aspectRatio: `${rawRatio}` };
  }
  if (typeof rawRatio === 'string') {
    const match = ASPECT_RATIO_PAIR_PATTERN.exec(rawRatio);
    if (match) {
      const width = Number(match[1]);
      const height = Number(match[2]);
      if (isPositiveFinite(width) && isPositiveFinite(height)) {
        return { aspectRatio: `${width} / ${height}` };
      }
    }
  }

  return { aspectRatio: '9 / 16' };
}

export default function MasonryVideoMediaArea({
  accessibleLabel,
  video,
  metadata,
  isUnavailable,
  isExpired,
  isProcessing,
  isFailed,
  failureReason,
  isFleetNsfwLocked,
  isDragEnabled,
  hasUpdateParent,
  hasPosterThumbnail,
  posterImageUrl,
  ingredientUrl,
  metadataLabel,
  videoRef,
  handleMediaDragStart,
  onClickIngredient,
  onRefresh,
  onImageLoad,
  onMediaError,
  onReprompt,
}: MasonryVideoMediaAreaProps) {
  const sharedWrapperProps = {
    'aria-label': accessibleLabel,
    'data-testid': `masonry-ingredient-${video.id}`,
    role: 'button' as const,
    tabIndex: 0,
    className: 'cursor-pointer relative w-full',
    draggable: isDragEnabled && hasUpdateParent,
    onDragStartCapture: handleMediaDragStart,
    style: getAspectRatioStyle(metadata, video),
    onClick: () => {
      if (!isFleetNsfwLocked) {
        onClickIngredient?.(video);
      }
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!isFleetNsfwLocked) {
          onClickIngredient?.(video);
        }
      }
    },
  };

  // A grant that is still pending carries no URL. A <video> pointed at the
  // placeholder image would fire `error` at once and report a saved asset as
  // unplayable, so the poster stands in until the grant resolves.
  const isPlaceholderShown = isUnavailable || isExpired || !ingredientUrl;

  return (
    <>
      {isPlaceholderShown ? (
        <div {...sharedWrapperProps}>
          {isProcessing && (
            <div
              className={
                'pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-sm' /* design-system-allow-content-color -- media overlay */
              }
            >
              <div
                role="presentation"
                className="pointer-events-auto max-w-full px-2"
                onClick={(e) => e.stopPropagation()}
              >
                <DropdownStatus
                  entity={video}
                  onStatusChange={onRefresh}
                  isStacked
                />
              </div>
            </div>
          )}

          {isFailed && (
            <MasonryFailureNotice
              failureReason={failureReason}
              ingredientId={video.id}
              reasonClassName="z-50"
              onRetry={onReprompt ? () => onReprompt(video) : undefined}
            />
          )}

          {isExpired && (
            <ExpiredVideoNotice className="z-10" ingredientId={video.id} />
          )}

          {posterImageUrl ? (
            <Image
              src={posterImageUrl}
              alt={accessibleLabel || metadataLabel || 'Video'}
              fill
              sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
              className={cn(
                'object-cover object-center outline-media',
                (isFailed || isExpired || isFleetNsfwLocked) && 'blur-sm',
              )}
              loading="lazy"
              onLoad={() => onImageLoad?.()}
            />
          ) : (
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-tertiary"
              data-testid={`masonry-video-no-poster-${video.id}`}
            />
          )}
        </div>
      ) : (
        <div {...sharedWrapperProps}>
          {/* The player zooms inside the clipped frame, like an image tile. */}
          <div
            className={cn('size-full', MASONRY_MEDIA_HOVER_CLASS)}
            data-motion="allow"
          >
            <VideoPlayer
              mediaProps={{ onError: onMediaError }}
              src={ingredientUrl}
              thumbnail={posterImageUrl ?? undefined}
              videoRef={videoRef}
              className="pointer-events-none select-none"
              config={{
                autoPlay: false,
                controls: false,
                loop: true,
                muted: true,
                playsInline: true,
                // With a real poster, a grid of videos must not each open a
                // network request and decoder on mount; hover playback loads it.
                preload: hasPosterThumbnail ? 'none' : 'metadata',
              }}
            />
          </div>
        </div>
      )}

      {isFleetNsfwLocked && (
        <div
          className={
            'absolute inset-0 z-40 flex items-center justify-center bg-black/40 px-4 text-center backdrop-blur-sm' /* design-system-allow-content-color -- media overlay */
          }
        >
          <div
            className={
              'rounded-full border border-white/20 bg-black/50 px-3 py-1 text-xs font-medium text-white' /* design-system-allow-content-color -- media overlay */
            }
          >
            Sensitive fleet asset
          </div>
        </div>
      )}
    </>
  );
}
