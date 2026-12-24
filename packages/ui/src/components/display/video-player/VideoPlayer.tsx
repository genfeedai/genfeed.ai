'use client';

import { cn } from '@genfeedai/helpers/formatting/cn';
import type {
  VideoPlayerConfig,
  VideoPlayerProps,
} from '@genfeedai/props/studio/video-player.props';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import Spinner from '@genfeedai/ui/primitives/spinner';
import { isPlaceholderPreviewUrl } from '@genfeedai/utils/media/ingredient-preview.util';
import VideoPlayerControls from '@ui/display/video-player/VideoPlayerControls';
import Image from 'next/image';
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  clampPlaybackTime,
  PLAYBACK_SEEK_STEP_SECONDS,
  playMediaElement,
  readFiniteDuration,
} from '../../media-player/playback-utils';

const DEFAULT_CONFIG: Required<VideoPlayerConfig> = {
  autoPlay: false,
  controls: true,
  loop: false,
  muted: false,
  playsInline: true,
  preload: 'metadata',
};

type WebkitDocument = Document & {
  webkitExitFullscreen?: () => Promise<void> | void;
  webkitFullscreenElement?: Element | null;
};

type WebkitVideoElement = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
};

function subscribeFullscreen(onStoreChange: () => void): () => void {
  if (typeof document === 'undefined') {
    return () => undefined;
  }
  document.addEventListener('fullscreenchange', onStoreChange);
  document.addEventListener('webkitfullscreenchange', onStoreChange);
  return () => {
    document.removeEventListener('fullscreenchange', onStoreChange);
    document.removeEventListener('webkitfullscreenchange', onStoreChange);
  };
}

function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') {
    return null;
  }
  return (
    document.fullscreenElement ??
    (document as WebkitDocument).webkitFullscreenElement ??
    null
  );
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(
      target.closest(
        'button, a, input, textarea, select, [role="slider"], [contenteditable="true"]',
      ),
    )
  );
}

interface VideoOverlayContentProps {
  hasError: boolean;
  thumbnail: string;
  showLoader: boolean;
}

function VideoOverlayContent({
  hasError,
  thumbnail,
  showLoader,
}: VideoOverlayContentProps): React.ReactNode {
  const imageSizes = '(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw';

  if (hasError) {
    return (
      <div className="relative size-full">
        <Image
          src={
            thumbnail ||
            `${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`
          }
          alt="Video unavailable"
          fill
          sizes={imageSizes}
          className="object-cover object-center outline-media"
        />
      </div>
    );
  }

  if (thumbnail) {
    return (
      <div className="relative size-full">
        <Image
          src={thumbnail}
          alt="Video thumbnail"
          fill
          sizes={imageSizes}
          className="object-cover object-center outline-media"
        />
      </div>
    );
  }

  if (showLoader) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-card">
        <Spinner />
      </div>
    );
  }

  return null;
}

export default function VideoPlayer({
  ariaLabel = 'Video player',
  mediaClassName,
  mediaProps = {},
  onLoad,
  onPlaybackError,
  videoRef,
  src = '',
  webmSrc,
  thumbnail: thumbnailProp = '',
  isActive = true,
  className = '',
  config = DEFAULT_CONFIG,
}: VideoPlayerProps) {
  // The ingredient model returns a generic Genfeed image as the poster of any
  // video without a stored thumbnail. Held as the overlay it would cover the
  // video until `loadeddata`, which a metadata-only preload never fires.
  const thumbnail = isPlaceholderPreviewUrl(thumbnailProp) ? '' : thumbnailProp;
  const containerRef = useRef<HTMLDivElement>(null);
  const internalVideoRef = useRef<HTMLVideoElement>(null);
  const resolvedVideoRef = videoRef ?? internalVideoRef;

  const resolvedControls =
    mediaProps.controls ?? config.controls ?? DEFAULT_CONFIG.controls;
  const resolvedMuted =
    mediaProps.muted ?? config.muted ?? DEFAULT_CONFIG.muted;
  const resolvedLoop = mediaProps.loop ?? config.loop ?? DEFAULT_CONFIG.loop;
  const resolvedPlaysInline =
    mediaProps.playsInline ?? config.playsInline ?? DEFAULT_CONFIG.playsInline;
  const resolvedAutoPlay =
    mediaProps.autoPlay ?? config.autoPlay ?? DEFAULT_CONFIG.autoPlay;
  const resolvedPreload =
    mediaProps.preload ?? config.preload ?? DEFAULT_CONFIG.preload;

  const shouldShowInitialLoader =
    Boolean(src || webmSrc) &&
    !mediaProps.poster &&
    !thumbnail &&
    resolvedPreload !== 'none';

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(resolvedMuted);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [showLoader, setShowLoader] = useState(shouldShowInitialLoader);

  const fullscreenElement = useSyncExternalStore(
    subscribeFullscreen,
    getFullscreenElement,
    () => null,
  );
  const isFullscreen =
    fullscreenElement !== null && fullscreenElement === containerRef.current;

  // use-effect-audit: ignore resets playback state from the video element after commit
  useEffect(() => {
    const nextShowLoader =
      Boolean(src || webmSrc) &&
      !mediaProps.poster &&
      !thumbnail &&
      resolvedPreload !== 'none';
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setIsLoaded(false);
    setHasError(false);
    setShowLoader(nextShowLoader);
    // This effect runs after commit. On a server-rendered page, or with a cached
    // file, the element can have failed or loaded before it, and no later event
    // would restore what the reset above just cleared.
    const element = resolvedVideoRef.current;
    if (element?.error) {
      setHasError(true);
      setShowLoader(false);
      return;
    }
    if (element && element.readyState >= HTMLMediaElement.HAVE_METADATA) {
      setDuration(readFiniteDuration(element));
      setIsMuted(element.muted);
      setShowLoader(false);
      // The thumbnail stays until there is a frame to show, as on `loadeddata`.
      if (
        !thumbnail ||
        element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
      ) {
        setIsLoaded(true);
      }
    }
  }, [
    src,
    webmSrc,
    mediaProps.poster,
    thumbnail,
    resolvedPreload,
    resolvedVideoRef,
  ]);

  // use-effect-audit: ignore pauses the video element when the player becomes inactive
  useEffect(() => {
    if (!isActive) resolvedVideoRef.current?.pause();
  }, [isActive, resolvedVideoRef]);

  const handlePlaybackFailure = useCallback(
    (error: unknown) => {
      if (onPlaybackError) {
        onPlaybackError(error);
      } else {
        setHasError(true);
      }
    },
    [onPlaybackError],
  );

  const handleTogglePlay = useCallback(() => {
    const video = resolvedVideoRef.current;
    if (!video || !(src || webmSrc)) return;
    if (video.paused) {
      playMediaElement(video, handlePlaybackFailure);
    } else {
      video.pause();
    }
  }, [handlePlaybackFailure, resolvedVideoRef, src, webmSrc]);

  const handleSeek = useCallback(
    (time: number) => {
      const video = resolvedVideoRef.current;
      if (!video) return;
      const knownDuration = readFiniteDuration(video) || duration;
      const nextTime = clampPlaybackTime(time, knownDuration);
      video.currentTime = nextTime;
      setCurrentTime(nextTime);
    },
    [duration, resolvedVideoRef],
  );

  const handleToggleMute = useCallback(() => {
    const video = resolvedVideoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  }, [resolvedVideoRef]);

  const handleToggleFullscreen = useCallback(() => {
    const container = containerRef.current;
    const video = resolvedVideoRef.current as WebkitVideoElement | null;
    if (!container) return;

    const doc = document as WebkitDocument;
    if (getFullscreenElement() === container) {
      const exit = document.exitFullscreen?.() ?? doc.webkitExitFullscreen?.();
      Promise.resolve(exit).catch(() => undefined);
      return;
    }

    if (typeof container.requestFullscreen === 'function') {
      Promise.resolve(container.requestFullscreen()).catch(() => undefined);
      return;
    }

    video?.webkitEnterFullscreen?.();
  }, [resolvedVideoRef]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!resolvedControls || hasError || !(src || webmSrc)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    const key = event.key.toLowerCase();
    const onInteractive = isInteractiveTarget(event.target);

    if (key === 'm' && !onInteractive) {
      event.preventDefault();
      handleToggleMute();
      return;
    }
    if (key === 'f' && !onInteractive) {
      event.preventDefault();
      handleToggleFullscreen();
      return;
    }
    if ((key === 'k' || event.key === ' ') && !onInteractive) {
      event.preventDefault();
      handleTogglePlay();
      return;
    }
    if (!onInteractive && duration > 0) {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handleSeek(currentTime - PLAYBACK_SEEK_STEP_SECONDS);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleSeek(currentTime + PLAYBACK_SEEK_STEP_SECONDS);
      }
    }
  };

  return (
    <div
      ref={containerRef}
      // Clip the video and its controls together, to the radius of the frame
      // around the player. A frame's own clip does not reach the video's
      // composited layer, so a corner of the picture showed past the
      // rounded controls bar.
      className={cn(
        'relative isolate h-full w-full overflow-hidden rounded-[inherit]',
        resolvedControls && !hasError && 'flex flex-col',
        className,
      )}
      onKeyDown={handleKeyDown}
    >
      {/* Show thumbnail or loading state when video isn't ready */}
      {((!isLoaded && (showLoader || thumbnail)) || hasError) && (
        <div
          className={cn(
            'pointer-events-none absolute inset-0 z-10',
            resolvedControls && !hasError && 'bottom-12',
          )}
        >
          <VideoOverlayContent
            hasError={hasError}
            thumbnail={thumbnail}
            showLoader={showLoader}
          />
        </div>
      )}

      <video
        {...mediaProps}
        aria-label={mediaProps['aria-label'] ?? ariaLabel}
        controls={false}
        muted={resolvedMuted}
        loop={resolvedLoop}
        playsInline={resolvedPlaysInline}
        autoPlay={resolvedAutoPlay}
        preload={resolvedPreload}
        tabIndex={
          mediaProps.tabIndex ??
          (resolvedControls && !hasError && (src || webmSrc) ? -1 : undefined)
        }
        ref={resolvedVideoRef}
        key={webmSrc ? JSON.stringify([webmSrc, src]) : undefined}
        src={webmSrc ? undefined : src || undefined}
        onClick={(event) => {
          if (mediaProps.onClick) {
            mediaProps.onClick(event);
            return;
          }
          if (resolvedControls && !hasError && (src || webmSrc)) {
            handleTogglePlay();
          }
        }}
        onLoadedMetadata={(event) => {
          setShowLoader(false);
          if (!thumbnail) {
            setIsLoaded(true);
          }
          setDuration(readFiniteDuration(event.currentTarget));
          setIsMuted(event.currentTarget.muted);
          mediaProps.onLoadedMetadata?.(event);
        }}
        onDurationChange={(event) => {
          setDuration(readFiniteDuration(event.currentTarget));
          mediaProps.onDurationChange?.(event);
        }}
        onTimeUpdate={(event) => {
          if (resolvedControls) {
            setCurrentTime(event.currentTarget.currentTime);
            // Playing proves the media has a length; never keep showing 0.
            const known = readFiniteDuration(event.currentTarget);
            if (known > 0) setDuration(known);
          }
          mediaProps.onTimeUpdate?.(event);
        }}
        onSeeked={(event) => {
          if (resolvedControls) {
            setCurrentTime(event.currentTarget.currentTime);
          }
          mediaProps.onSeeked?.(event);
        }}
        onPlay={(event) => {
          setIsPlaying(true);
          mediaProps.onPlay?.(event);
        }}
        onPause={(event) => {
          setIsPlaying(false);
          mediaProps.onPause?.(event);
        }}
        onEnded={(event) => {
          setIsPlaying(false);
          mediaProps.onEnded?.(event);
        }}
        onVolumeChange={(event) => {
          setIsMuted(event.currentTarget.muted);
          mediaProps.onVolumeChange?.(event);
        }}
        onLoadedData={(event) => {
          setIsLoaded(true);
          setHasError(false);
          setShowLoader(false);
          onLoad?.();
          mediaProps.onLoadedData?.(event);
        }}
        onCanPlay={(event) => {
          setIsLoaded(true);
          setShowLoader(false);
          mediaProps.onCanPlay?.(event);
        }}
        onError={(event) => {
          setHasError(true);
          setIsLoaded(false);
          setShowLoader(false);
          mediaProps.onError?.(event);
        }}
        className={cn(
          'size-full object-contain object-center',
          resolvedControls && !hasError && 'min-h-0 flex-auto',
          resolvedControls &&
            !hasError &&
            Boolean(src || webmSrc) &&
            !mediaProps.onClick &&
            'cursor-pointer',
          mediaClassName,
          (isLoaded || mediaProps.poster) && !hasError
            ? 'opacity-100'
            : 'opacity-0',
        )}
      >
        {webmSrc && (
          <>
            <source src={webmSrc} type="video/webm" />
            <source src={src} type="video/mp4" />
          </>
        )}
      </video>
      {resolvedControls && !hasError && (
        <VideoPlayerControls
          currentTime={currentTime}
          duration={duration}
          isDisabled={!(src || webmSrc)}
          isFullscreen={isFullscreen}
          isMuted={isMuted}
          isPlaying={isPlaying}
          onSeek={handleSeek}
          onToggleFullscreen={handleToggleFullscreen}
          onToggleMute={handleToggleMute}
          onTogglePlay={handleTogglePlay}
        />
      )}
    </div>
  );
}
