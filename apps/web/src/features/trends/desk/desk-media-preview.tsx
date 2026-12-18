'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { getMediaMasonrySpan } from '@genfeedai/hooks/ui/use-masonry-grid/masonry-windowing.util';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import {
  getDeskMediaAspectRatio,
  getDeskMediaRow,
  getDeskMediaSource,
} from '@/features/trends/desk/desk-media-source';
import { useTrendCoverRepair } from '@/features/trends/hooks/use-trend-cover-repair/use-trend-cover-repair';
import type { DeskMediaPreviewProps } from '@/features/trends/props/discovery-desk.props';

export default function DeskMediaPreview({
  item,
  isActive,
  isNativeAspect = false,
  className,
  mediaClassName,
  onThumbnailError,
}: DeskMediaPreviewProps) {
  const {
    directUrl,
    embedUrl,
    thumbnail: sourceThumbnail,
  } = getDeskMediaSource(item);
  const mediaRow = getDeskMediaRow(item);
  const { cover: thumbnail, repairCover } = useTrendCoverRepair({
    id: mediaRow?.id,
    kind: mediaRow?.kind ?? 'video',
    platform: item.platform,
    thumbnail: sourceThumbnail,
  });
  const containerRef = useRef<HTMLDivElement>(null);
  const [isReady, setIsReady] = useState(false);
  const [isInViewport, setIsInViewport] = useState(true);
  const [isVisible, setIsVisible] = useState(true);
  const [failedThumbnail, setFailedThumbnail] = useState<string | null>(null);
  const [naturalAspect, setNaturalAspect] = useState<string | null>(null);
  const [failedPlayback, setFailedPlayback] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const playbackUrl =
    [directUrl, embedUrl].find((url) => url && !failedPlayback.has(url)) ??
    null;
  const handlePlaybackError = () => {
    if (playbackUrl)
      setFailedPlayback((previous) => new Set([...previous, playbackUrl]));
  };

  // use-effect-audit: ignore timer outside React
  useEffect(() => {
    if (!isActive) {
      setIsReady(false);
      return;
    }
    const timer = setTimeout(() => setIsReady(true), 200);
    return () => clearTimeout(timer);
  }, [isActive]);

  // use-effect-audit: ignore subscribes to browser events
  useEffect(() => {
    const updateVisibility = () => setIsVisible(!document.hidden);
    updateVisibility();
    document.addEventListener('visibilitychange', updateVisibility);
    return () =>
      document.removeEventListener('visibilitychange', updateVisibility);
  }, []);

  // use-effect-audit: ignore observes DOM elements with a browser observer
  useEffect(() => {
    if (!containerRef.current || typeof IntersectionObserver === 'undefined')
      return;
    const observer = new IntersectionObserver(([entry]) => {
      setIsInViewport(entry.isIntersecting);
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  const isPlaying =
    isActive && isReady && isVisible && isInViewport && Boolean(playbackUrl);
  // A masonry tile keeps the signal's own shape: video by platform, an image
  // by its pixels once loaded (4:5 until then, the common feed ratio).
  const aspectRatio = isNativeAspect
    ? (getDeskMediaAspectRatio(item) ?? naturalAspect ?? '4 / 5')
    : undefined;
  return (
    <div
      ref={containerRef}
      className={cn(
        'relative w-full overflow-hidden rounded-lg bg-muted',
        !isNativeAspect && 'aspect-video',
        className,
      )}
      data-masonry-span={
        isNativeAspect
          ? getMediaMasonrySpan(item.contentType === 'video', aspectRatio)
          : undefined
      }
      style={aspectRatio ? { aspectRatio } : undefined}
    >
      {thumbnail && failedThumbnail !== thumbnail ? (
        <Image
          alt={item.title || item.text || ''}
          className={cn('object-cover', mediaClassName)}
          data-motion={mediaClassName ? 'allow' : undefined}
          fill
          sizes="(min-width: 1280px) 25vw, (min-width: 768px) 33vw, 100vw"
          src={thumbnail}
          unoptimized
          onError={() => {
            setFailedThumbnail(thumbnail);
            repairCover();
            onThumbnailError?.();
          }}
          onLoad={(event) => {
            const { naturalHeight, naturalWidth } = event.currentTarget;
            if (naturalWidth > 0 && naturalHeight > 0) {
              setNaturalAspect(`${naturalWidth} / ${naturalHeight}`);
            }
          }}
        />
      ) : (
        <div className="flex size-full items-center justify-center text-muted-foreground">
          {getPlatformIcon(item.platform, 'size-8')}
        </div>
      )}
      {isPlaying && playbackUrl === directUrl && directUrl ? (
        <VideoPlayer
          src={directUrl}
          thumbnail={thumbnail || ''}
          mediaProps={{ onError: handlePlaybackError }}
          config={{
            autoPlay: true,
            controls: false,
            loop: true,
            muted: true,
            playsInline: true,
            preload: 'none',
          }}
          className="pointer-events-none absolute inset-0"
        />
      ) : isPlaying && embedUrl ? (
        <iframe
          tabIndex={-1}
          allow="autoplay; encrypted-media; fullscreen"
          className="pointer-events-none absolute inset-0 size-full border-0"
          src={embedUrl}
          title={item.title || 'Video preview'}
          referrerPolicy="strict-origin-when-cross-origin"
          onError={handlePlaybackError}
        />
      ) : null}
    </div>
  );
}
