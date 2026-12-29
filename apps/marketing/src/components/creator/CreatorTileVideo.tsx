'use client';

import VideoSoundToggle from '@ui/masonry/shared/VideoSoundToggle';
import {
  createContext,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';

/** The frame a clip has before its own size is known: a phone video. */
const FALLBACK_ASPECT_RATIO = 9 / 16;

interface TileVideoContextValue {
  isHovering: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
}

const TileVideoContext = createContext<TileVideoContextValue | null>(null);

interface CreatorTileVideoHoverProps {
  children: ReactNode;
  className?: string;
}

/**
 * The tile around a video: a mouse over it plays the clip muted, leaving it
 * stops the clip and puts it back on its first frame. A touch screen has no
 * hover, so a tap just opens the post, which has the full player.
 */
export function CreatorTileVideoHover({
  children,
  className,
}: CreatorTileVideoHoverProps): React.ReactElement {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isHovering, setIsHovering] = useState(false);

  const handleEnter = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse') {
      return;
    }
    const video = videoRef.current;
    if (video) {
      video.muted = true;
      video.play?.()?.catch(() => undefined);
    }
    setIsHovering(true);
  }, []);

  const handleLeave = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse') {
      return;
    }
    const video = videoRef.current;
    if (video) {
      video.pause?.();
      video.muted = true;
      video.currentTime = 0.1;
    }
    setIsHovering(false);
  }, []);

  const value = useMemo(() => ({ isHovering, videoRef }), [isHovering]);

  return (
    <TileVideoContext.Provider value={value}>
      <div
        className={className}
        onPointerEnter={handleEnter}
        onPointerLeave={handleLeave}
      >
        {children}
      </div>
    </TileVideoContext.Provider>
  );
}

interface CreatorTileVideoProps {
  /** The frame's real height over its width, when the API knows it. */
  height?: number;
  /** Fills its positioned frame, cropping mostly below the face, instead of setting the height. */
  isFilled?: boolean;
  src: string;
  width?: number;
}

/**
 * The clip itself, drawn at its real frame: its width follows the tile and its
 * height follows the clip, so a 9:16 video is tall and never cropped to a strip.
 * The size comes from the API; a clip without one takes it from the file.
 */
export function CreatorTileVideo({
  height,
  isFilled = false,
  src,
  width,
}: CreatorTileVideoProps): React.ReactElement {
  const context = useContext(TileVideoContext);
  const [measured, setMeasured] = useState<number | null>(null);
  const known = width && height ? width / height : null;
  const aspectRatio = known ?? measured ?? FALLBACK_ASPECT_RATIO;

  return (
    <video
      className={
        isFilled
          ? 'absolute inset-0 size-full bg-card object-cover object-[50%_25%]'
          : 'block h-auto w-full bg-card object-cover'
      }
      loop
      muted
      onLoadedMetadata={(event) => {
        const { videoHeight, videoWidth } = event.currentTarget;
        if (!known && videoWidth > 0 && videoHeight > 0) {
          setMeasured(videoWidth / videoHeight);
        }
      }}
      playsInline
      preload="metadata"
      ref={(node) => {
        if (context) {
          context.videoRef.current = node;
        }
      }}
      src={src}
      style={isFilled ? undefined : { aspectRatio }}
    />
  );
}

/** The round sound button over a playing clip; it shows only while the mouse is over the tile. */
export function CreatorTileSound(): React.ReactElement | null {
  const context = useContext(TileVideoContext);

  if (!context?.isHovering) {
    return null;
  }

  return <VideoSoundToggle videoRef={context.videoRef} />;
}
