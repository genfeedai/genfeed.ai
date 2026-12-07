'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { VideoPlayerControlsProps } from '@genfeedai/props/studio/video-player.props';
import { Button } from '@genfeedai/ui/primitives/button';
import { Slider } from '@genfeedai/ui/primitives/slider';
import {
  Maximize,
  Minimize,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  clampPlaybackTime,
  formatPlaybackTime,
} from '../../media-player/playback-utils';

/**
 * Transport for the shared video player, drawn like the shared audio
 * `MediaPlayer`: a round overlay play button, a thin seek line, and `m:ss / m:ss`
 * time. While paused the play button sits centred on the poster; while
 * playing it gives way to the footer, where the same button pauses.
 */
export default function VideoPlayerControls({
  currentTime,
  duration,
  isDisabled = false,
  isFullscreen,
  isMuted,
  isPlaying,
  onSeek,
  onToggleFullscreen,
  onToggleMute,
  onTogglePlay,
}: VideoPlayerControlsProps) {
  const playLabel = isPlaying ? 'Pause video' : 'Play video';
  const fullscreenLabel = isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen';
  const clampedTime = clampPlaybackTime(currentTime, duration);

  return (
    <>
      {isPlaying ? null : (
        // Sized to the button, not the poster, so the video's own click still works.
        // Centred in the space above the footer so short players keep it clickable.
        <div className="nodrag nopan absolute top-[calc((100%-2.5rem)/2)] left-1/2 z-20 -translate-x-1/2 -translate-y-1/2">
          <Button
            ariaLabel={playLabel}
            className="size-14 shrink-0 rounded-full backdrop-blur-sm"
            isDisabled={isDisabled}
            size={ButtonSize.ICON}
            variant={ButtonVariant.OVERLAY}
            withWrapper={false}
            onClick={(event) => {
              // Keep the click off any card or slide wrapped around the player.
              event.stopPropagation();
              onTogglePlay();
            }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <Play
              aria-hidden="true"
              className="size-6 translate-x-0.5 fill-current"
            />
          </Button>
        </div>
      )}
      <div
        className="nodrag nopan absolute inset-x-0 bottom-0 z-20 flex flex-wrap items-center gap-1 border-t border-border/40 bg-background/90 px-2.5 py-1.5 text-foreground"
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        role="group"
        aria-label="Video controls"
      >
        {isPlaying ? (
          <Button
            ariaLabel={playLabel}
            className="shrink-0 rounded-full"
            isDisabled={isDisabled}
            size={ButtonSize.ICON}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
            onClick={onTogglePlay}
          >
            <Pause aria-hidden="true" className="size-4" />
          </Button>
        ) : null}
        <Slider
          aria-label="Seek video"
          min={0}
          max={duration || 1}
          step={0.1}
          value={[duration > 0 ? clampedTime : 0]}
          disabled={isDisabled || !duration}
          className="order-first w-full basis-full"
          onValueChange={([time]) => {
            if (time !== undefined) onSeek(time);
          }}
        />
        <span className="flex-1 whitespace-nowrap text-2xs tabular-nums text-muted-foreground">
          {formatPlaybackTime(clampedTime, duration, { alwaysShowTotal: true })}
        </span>
        <Button
          aria-pressed={isMuted}
          ariaLabel={isMuted ? 'Unmute video' : 'Mute video'}
          isDisabled={isDisabled}
          size={ButtonSize.MICRO}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
          onClick={onToggleMute}
        >
          {isMuted ? (
            <VolumeX aria-hidden="true" className="size-4" />
          ) : (
            <Volume2 aria-hidden="true" className="size-4" />
          )}
        </Button>
        <Button
          aria-pressed={isFullscreen}
          ariaLabel={fullscreenLabel}
          isDisabled={isDisabled}
          size={ButtonSize.MICRO}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
          onClick={onToggleFullscreen}
        >
          {isFullscreen ? (
            <Minimize aria-hidden="true" className="size-4" />
          ) : (
            <Maximize aria-hidden="true" className="size-4" />
          )}
        </Button>
      </div>
    </>
  );
}
